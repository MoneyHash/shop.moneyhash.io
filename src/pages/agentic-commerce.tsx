import {
  CSSProperties,
  FormEvent,
  KeyboardEvent,
  ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { ArrowLeft, ArrowUp, Plus, ShoppingBag, X } from 'lucide-react';
import MoneyHash from '@moneyhash/js-sdk/headless';
import Agentic from '@moneyhash/js-sdk/plugins/agentic';
import MoneyHashAgenticCommerce, {
  MoneyHashAgenticCommerceAppearance,
  MoneyHashAgenticCommerceColors,
  MoneyHashAgenticCommerceConfig,
  MoneyHashAgenticCommercePromptPill,
  MoneyHashAgenticCommerceTheme,
} from '@moneyhash/js-sdk/agentic-commerce';
import NavBar from '@/components/navbar';
import { MoneyHashLogo } from '@/components/moneyHashLogo';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/utils/cn';
import { logJSON } from '@/utils/logJSON';
import { applyMoneyHashEnv } from '@/utils/moneyHashEnv';
import safeLocalStorage from '@/utils/safeLocalStorage';

const AGENTIC_URL = 'https://staging-agentic.moneyhash.io';
const CHAT_WIDGET_URL = 'https://stg-commerce-chat.moneyhash.io';

// The staging agentic service talks to staging core, so the SDK does too.
applyMoneyHashEnv('staging');
window.MONEYHASH_CHAT_WIDGET_URL = CHAT_WIDGET_URL;

type Theme = MoneyHashAgenticCommerceTheme;
type ColorKey = keyof MoneyHashAgenticCommerceColors;
type PromptPill = MoneyHashAgenticCommercePromptPill;

type Settings = {
  apiKey: string;
  publicApiKey: string;
  customerId: string;
};

/** A chat session plus what it was created with, so the widget can be rebuilt after a refresh. */
type ChatSession = {
  chatSession: string;
  publicApiKey: string;
  customerId: string;
  createdAt: string;
};

type AppearanceSettings = {
  assistantName: string;
  logoUrl: string;
  borderRadius: string;
  colors: Record<Theme, MoneyHashAgenticCommerceColors>;
  quickPrompts: string[];
  cartPopularPicks: PromptPill[];
};

const STORAGE_KEYS = {
  settings: 'agentic-commerce-settings',
  session: 'agentic-commerce-session',
  appearance: 'agentic-commerce-appearance',
  theme: 'agentic-commerce-theme',
};

const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  publicApiKey: '',
  customerId: '',
};

/** The widget's default `assistantName`. */
const DEFAULT_ASSISTANT_NAME = 'Shopping Assistant';

const DEFAULT_APPEARANCE: AppearanceSettings = {
  assistantName: DEFAULT_ASSISTANT_NAME,
  logoUrl: '',
  borderRadius: '',
  colors: { light: {}, dark: {} },
  // The widget shows none by default; these fit the sample merchant's catalog.
  quickPrompts: [
    'Show me bags you have',
    'What shoes do you have?',
    'Help me find a gift',
  ],
  cartPopularPicks: [
    { label: 'Bags', prompt: 'Show me your bags' },
    { label: 'Shoes', prompt: 'Show me your shoes' },
    { label: 'Accessories', prompt: 'Show me your accessories' },
  ],
};

const COLOR_FIELDS: { key: ColorKey; label: string }[] = [
  { key: 'background', label: 'Background' },
  { key: 'foreground', label: 'Text' },
  { key: 'primary', label: 'Primary' },
  { key: 'primaryForeground', label: 'Text on primary' },
  { key: 'muted', label: 'Muted' },
  { key: 'mutedForeground', label: 'Muted text' },
  { key: 'border', label: 'Border' },
  { key: 'success', label: 'Success' },
];

/** The widget's own defaults (commerce-chat-widget `index.css`), as hex. */
const DEFAULT_COLORS: Record<
  Theme,
  Required<MoneyHashAgenticCommerceColors>
> = {
  light: {
    background: '#ffffff',
    foreground: '#0a0a0a',
    primary: '#171717',
    primaryForeground: '#fafafa',
    muted: '#f5f5f5',
    mutedForeground: '#737373',
    border: '#e5e5e5',
    success: '#16a34a',
  },
  dark: {
    background: '#0a0a0a',
    foreground: '#fafafa',
    primary: '#e5e5e5',
    primaryForeground: '#171717',
    muted: '#262626',
    mutedForeground: '#a3a3a3',
    border: '#ffffff1a',
    success: '#22c55e',
  },
};

// `#rrggbb`, optionally with alpha; the picker takes the first six digits.
const HEX_COLOR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = safeLocalStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: unknown) {
  safeLocalStorage.setItem(key, JSON.stringify(value));
}

function errorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail ?? error.response?.data;
    return detail ? JSON.stringify(detail) : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

function toSdkAppearance({
  borderRadius,
  colors,
}: AppearanceSettings): MoneyHashAgenticCommerceAppearance {
  const radius = borderRadius.trim();
  // A blank or default color is left out, so the widget still derives it from
  // the colors that were changed (e.g. readable text on a new primary).
  const overridesOnly = (theme: Theme) =>
    Object.fromEntries(
      Object.entries(colors[theme]).filter(([key, value]) => {
        const color = value?.trim().toLowerCase();
        return color && color !== DEFAULT_COLORS[theme][key as ColorKey];
      }),
    );
  return {
    borderRadius:
      radius === '' ? undefined : Number.isNaN(+radius) ? radius : +radius,
    colors: { light: overridesOnly('light'), dark: overridesOnly('dark') },
  };
}

type AppearanceField =
  | 'logoUrl'
  | 'borderRadius'
  | `${Theme}.${ColorKey}`
  | `quickPrompts.${number}`
  | `cartPopularPicks.${number}.${keyof PromptPill}`;
type AppearanceErrors = Partial<Record<AppearanceField, string>>;

type EditorTab = 'branding' | 'colors' | 'prompts';

const EDITOR_TABS: { id: EditorTab; label: string }[] = [
  { id: 'branding', label: 'Branding' },
  { id: 'colors', label: 'Colors' },
  { id: 'prompts', label: 'Prompts' },
];

function tabForField(field: AppearanceField): EditorTab {
  if (field === 'logoUrl' || field === 'borderRadius') return 'branding';
  if (
    field.startsWith('quickPrompts.') ||
    field.startsWith('cartPopularPicks.')
  )
    return 'prompts';
  return 'colors';
}

function logoUrlError(value: string) {
  const logoUrl = value.trim();
  if (logoUrl === '') return undefined;
  try {
    const { protocol } = new URL(logoUrl);
    if (['https:', 'http:', 'data:'].includes(protocol)) return undefined;
  } catch {
    // Not an absolute URL; reported below.
  }
  return 'Use a full image URL, e.g. https://example.com/logo.png.';
}

function borderRadiusError(value: string) {
  const radius = value.trim();
  if (radius === '') return undefined;
  if (!Number.isNaN(+radius)) {
    return Number.isFinite(+radius) && +radius >= 0
      ? undefined
      : 'Use a number of px, 0 or more.';
  }
  // The widget sizes its corners from the radius with calc(), so it has to be
  // a single non-negative length, e.g. `12px` or `0.75rem`.
  return !radius.startsWith('-') &&
    CSS.supports('width', `calc(${radius} + 0px)`)
    ? undefined
    : 'Use a number of px or one CSS length, e.g. 12px or 0.75rem.';
}

function colorError(value: string) {
  const color = value.trim();
  return color === '' || CSS.supports('color', color)
    ? undefined
    : 'Not a valid CSS color.';
}

/**
 * Flags blank and repeated entries. The widget keys its pills by their text,
 * and a repeat would show the same pill twice anyway.
 */
function listErrors(
  values: string[],
  fieldFor: (index: number) => AppearanceField,
): AppearanceErrors {
  const seen = new Set<string>();
  return Object.fromEntries(
    values.flatMap((value, index) => {
      const text = value.trim().toLowerCase();
      const repeated = seen.has(text);
      seen.add(text);
      if (text === '') {
        return [[fieldFor(index), 'Enter some text or remove the row.']];
      }
      return repeated ? [[fieldFor(index), 'Already in the list.']] : [];
    }),
  );
}

function validateAppearance(appearance: AppearanceSettings) {
  const errors: AppearanceErrors = {};
  const logoError = logoUrlError(appearance.logoUrl);
  if (logoError) errors.logoUrl = logoError;
  const radiusError = borderRadiusError(appearance.borderRadius);
  if (radiusError) errors.borderRadius = radiusError;
  (['light', 'dark'] as const).forEach(theme =>
    Object.entries(appearance.colors[theme]).forEach(([key, value]) => {
      const error = colorError(value ?? '');
      if (error) errors[`${theme}.${key as ColorKey}`] = error;
    }),
  );
  Object.assign(
    errors,
    listErrors(appearance.quickPrompts, i => `quickPrompts.${i}`),
    listErrors(
      appearance.cartPopularPicks.map(({ label }) => label),
      i => `cartPopularPicks.${i}.label`,
    ),
  );
  appearance.cartPopularPicks.forEach(({ prompt }, i) => {
    if (prompt.trim() === '') {
      errors[`cartPopularPicks.${i}.prompt`] = 'Enter the message to send.';
    }
  });
  return errors;
}

/** Trims every value and drops blank colors, which fall back to the default. */
function normalizeAppearance({
  assistantName,
  logoUrl,
  borderRadius,
  colors,
  quickPrompts,
  cartPopularPicks,
}: AppearanceSettings): AppearanceSettings {
  const trimmed = (palette: MoneyHashAgenticCommerceColors) =>
    Object.fromEntries(
      Object.entries(palette)
        .map(([key, value]) => [key, value?.trim()])
        .filter(([, value]) => value),
    );
  return {
    // A blank name falls back to the widget's default, so show that instead.
    assistantName: assistantName.trim() || DEFAULT_ASSISTANT_NAME,
    logoUrl: logoUrl.trim(),
    borderRadius: borderRadius.trim(),
    colors: { light: trimmed(colors.light), dark: trimmed(colors.dark) },
    quickPrompts: quickPrompts.map(prompt => prompt.trim()),
    cartPopularPicks: cartPopularPicks.map(({ label, prompt }) => ({
      label: label.trim(),
      prompt: prompt.trim(),
    })),
  };
}

async function createChatSession(settings: Settings): Promise<ChatSession> {
  const customerId = settings.customerId.trim();
  const { data: token } = await axios.post<{ chat_token: string }>(
    `${AGENTIC_URL}/commerce/agent/chat-tokens/`,
    { customer: customerId },
    { headers: { 'X-Api-Key': settings.apiKey.trim() } },
  );
  const { data: session } = await axios.post<{ chat_session: string }>(
    `${AGENTIC_URL}/commerce/agent/chat-sessions/`,
    { chat_token: token.chat_token },
  );
  return {
    chatSession: session.chat_session,
    publicApiKey: settings.publicApiKey.trim(),
    customerId,
    createdAt: new Date().toISOString(),
  };
}

type PreviewColors = Required<MoneyHashAgenticCommerceColors> & {
  /**
   * The SDK draws the launcher and doesn't derive its ring from the
   * background like the panel does: an unset border keeps the default.
   */
  launcherBorder: string;
};

// The widget's fallbacks for colors left at their default
// (commerce-chat-widget `lib/appearance.ts`), on the preview's variables.
const READABLE_ON_PRIMARY =
  'oklch(from var(--w-primary) clamp(0, (0.62 - l) * 1000, 1) 0 0)';
const MUTED_FROM_BACKGROUND =
  'color-mix(in oklch, var(--w-foreground) 6%, var(--w-background))';
const BORDER_FROM_BACKGROUND =
  'color-mix(in oklch, var(--w-foreground) 12%, var(--w-background))';

/** The draft palette as the widget would paint it, ignoring invalid colors. */
function resolvePreviewColors(
  theme: Theme,
  draftColors: MoneyHashAgenticCommerceColors,
): PreviewColors {
  const defaults = DEFAULT_COLORS[theme];
  const custom = (key: ColorKey) => {
    const value = draftColors[key]?.trim();
    return value && !colorError(value) && value.toLowerCase() !== defaults[key]
      ? value
      : undefined;
  };
  const background = custom('background');
  const primary = custom('primary');
  const border = custom('border');
  return {
    background: background ?? defaults.background,
    foreground: custom('foreground') ?? defaults.foreground,
    primary: primary ?? defaults.primary,
    primaryForeground:
      custom('primaryForeground') ??
      (primary ? READABLE_ON_PRIMARY : defaults.primaryForeground),
    muted:
      custom('muted') ?? (background ? MUTED_FROM_BACKGROUND : defaults.muted),
    mutedForeground: custom('mutedForeground') ?? defaults.mutedForeground,
    border: border ?? (background ? BORDER_FROM_BACKGROUND : defaults.border),
    launcherBorder: border ?? defaults.border,
    success: custom('success') ?? defaults.success,
  };
}

/** The widget's default corner radius. */
const DEFAULT_RADIUS = '0.625rem';

function toSdkRadius(value: string) {
  const radius = value.trim();
  if (radius === '') return DEFAULT_RADIUS;
  return Number.isNaN(+radius) ? radius : `${+radius}px`;
}

/**
 * Payments in the chat go through the agentic service's sample merchant, which
 * creates and charges consents for its own checkouts with its own API key, and
 * creates Triggers for buying later. The sample merchant only finds checkouts
 * of the customer the chat token was issued for, so every call names that
 * customer.
 */
function samplePaymentHandlers(
  customerId: string,
): Pick<
  MoneyHashAgenticCommerceConfig,
  'onCreateConsent' | 'onExecutePayment' | 'onCreateTrigger'
> {
  const merchantUrl = `${AGENTIC_URL}/sample-merchant`;
  const headers = { 'X-Customer-Id': customerId };
  return {
    onCreateConsent: async ({ checkoutId, savedCardId }) => {
      const { data } = await axios.post<{
        consent_id: string;
        intent_id: string | null;
        intent_secret: string | null;
      }>(
        `${merchantUrl}/consents`,
        { checkout_id: checkoutId, saved_card_id: savedCardId },
        { headers },
      );
      logJSON.response('Create consent', data);
      return {
        consentId: data.consent_id,
        intentId: data.intent_id,
        intentSecret: data.intent_secret,
      };
    },
    onExecutePayment: async ({ consentId }) => {
      const response = await axios.post<{ order_id?: string }>(
        `${merchantUrl}/consents/${consentId}/execute`,
        undefined,
        { headers },
      );
      logJSON.response('Execute payment', response.data);
      // 202: still processing; the agent confirms the outcome itself.
      if (response.status === 202) return { orderId: null };
      return { orderId: response.data.order_id ?? null };
    },
    onCreateTrigger: async ({ proposal, savedCardId }) => {
      const { data } = await axios.post<{
        consent_id: string;
        intent_id: string | null;
        intent_secret: string | null;
        trigger_id: string;
      }>(
        `${merchantUrl}/triggers`,
        { proposal, saved_card_id: savedCardId },
        { headers },
      );
      logJSON.response('Create trigger', data);
      return {
        consentId: data.consent_id,
        intentId: data.intent_id,
        intentSecret: data.intent_secret,
        triggerId: data.trigger_id,
      };
    },
  };
}

export default function AgenticCommerce() {
  const [settings, setSettings] = useState<Settings>(() =>
    readStored(STORAGE_KEYS.settings, DEFAULT_SETTINGS),
  );
  const [session, setSession] = useState<ChatSession | null>(() =>
    readStored<ChatSession | null>(STORAGE_KEYS.session, null),
  );
  // `appearance` is what the widget uses; `draft` is what the form edits until
  // Update applies it.
  const [appearance, setAppearance] = useState<AppearanceSettings>(() =>
    readStored(STORAGE_KEYS.appearance, DEFAULT_APPEARANCE),
  );
  const [draft, setDraft] = useState(appearance);
  const [appearanceErrors, setAppearanceErrors] = useState<AppearanceErrors>(
    {},
  );
  // A logo URL the preview could not load, to warn before it reaches the widget.
  const [brokenLogoUrl, setBrokenLogoUrl] = useState<string>();
  const [theme, setTheme] = useState<Theme>(() =>
    safeLocalStorage.getItem(STORAGE_KEYS.theme) === 'dark' ? 'dark' : 'light',
  );
  const [editorTab, setEditorTab] = useState<EditorTab>('branding');
  const [previewView, setPreviewView] = useState<PreviewView>('conversation');
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  const [isVisible, setIsVisible] = useState(true);

  const widgetRef = useRef<MoneyHashAgenticCommerce | null>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  // Carried across re-renders of the widget, e.g. after an appearance change.
  const widgetStateRef = useRef({ isOpen: false, isVisible: true });

  useEffect(() => writeStored(STORAGE_KEYS.settings, settings), [settings]);
  useEffect(
    () => writeStored(STORAGE_KEYS.appearance, appearance),
    [appearance],
  );
  useEffect(() => {
    safeLocalStorage.setItem(STORAGE_KEYS.theme, theme);
    widgetRef.current?.setTheme(theme);
  }, [theme]);

  // The widget takes its appearance at construction, so a change rebuilds it.
  useEffect(() => {
    if (!session) return undefined;

    const moneyHash = new MoneyHash({
      type: 'payment',
      publicApiKey: session.publicApiKey,
      plugins: [new Agentic()],
    });
    const widget = new MoneyHashAgenticCommerce({
      chatSession: session.chatSession,
      publicApiKey: session.publicApiKey,
      customerId: session.customerId,
      moneyHash,
      ...samplePaymentHandlers(session.customerId),
      theme: themeRef.current,
      assistantName: appearance.assistantName || undefined,
      logoUrl: appearance.logoUrl || undefined,
      appearance: toSdkAppearance(appearance),
      quickPrompts: appearance.quickPrompts,
      cartPopularPicks: appearance.cartPopularPicks,
    });

    try {
      widget.render();
    } catch (error) {
      toast.error(errorMessage(error));
      logJSON.error('Render widget', error);
      return undefined;
    }
    if (widgetStateRef.current.isOpen) widget.open();
    if (!widgetStateRef.current.isVisible) widget.hide();
    widgetRef.current = widget;

    return () => {
      widgetStateRef.current = {
        // The SDK has no public getter for the panel's open state.
        isOpen: Boolean((widget as unknown as { isOpen?: boolean }).isOpen),
        isVisible: widget.isVisible,
      };
      widget.destroy();
      widgetRef.current = null;
    };
  }, [session, appearance]);

  const updateSetting = (key: keyof Settings) => (value: string) =>
    setSettings(current => ({ ...current, [key]: value }));

  const onCreateSession = async () => {
    const missing = (
      [
        ['apiKey', 'Account API Key'],
        ['publicApiKey', 'Public Account API Key'],
        ['customerId', 'Customer ID'],
      ] as const
    ).filter(([key]) => !settings[key].trim());
    if (missing.length) {
      toast.error(`Missing: ${missing.map(([, label]) => label).join(', ')}`);
      return;
    }

    setIsCreatingSession(true);
    try {
      const newSession = await createChatSession(settings);
      logJSON.response('Create chat session', newSession);
      writeStored(STORAGE_KEYS.session, newSession);
      widgetStateRef.current = { isOpen: false, isVisible: true };
      setIsVisible(true);
      setSession(newSession);
      toast.success('Chat session created');
    } catch (error) {
      toast.error(`Could not create a chat session: ${errorMessage(error)}`);
      logJSON.error('Create chat session', error);
    } finally {
      setIsCreatingSession(false);
    }
  };

  const onClearSession = () => {
    safeLocalStorage.removeItem(STORAGE_KEYS.session);
    setSession(null);
  };

  const sessionIsStale =
    session !== null &&
    (session.publicApiKey !== settings.publicApiKey.trim() ||
      session.customerId !== settings.customerId.trim());

  const runOnWidget = (action: (widget: MoneyHashAgenticCommerce) => void) => {
    const widget = widgetRef.current;
    if (!widget) return;
    action(widget);
    setIsVisible(widget.isVisible);
  };

  const hasAppearanceChanges =
    JSON.stringify(draft) !== JSON.stringify(appearance);

  const clearAppearanceErrors = (
    matches: (field: AppearanceField) => boolean,
  ) =>
    setAppearanceErrors(current =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([field]) => !matches(field as AppearanceField),
        ),
      ),
    );

  const updateAssistantName = (value: string) =>
    setDraft(current => ({ ...current, assistantName: value }));

  const updateLogoUrl = (value: string) => {
    setDraft(current => ({ ...current, logoUrl: value }));
    clearAppearanceErrors(field => field === 'logoUrl');
  };

  const updateBorderRadius = (value: string) => {
    setDraft(current => ({ ...current, borderRadius: value }));
    clearAppearanceErrors(field => field === 'borderRadius');
  };

  const updateColor = (key: ColorKey, value: string) => {
    setDraft(current => ({
      ...current,
      colors: {
        ...current.colors,
        [theme]: { ...current.colors[theme], [key]: value },
      },
    }));
    clearAppearanceErrors(field => field === `${theme}.${key}`);
  };

  const updateQuickPrompt = (index: number, value: string) => {
    setDraft(current => ({
      ...current,
      quickPrompts: current.quickPrompts.map((prompt, i) =>
        i === index ? value : prompt,
      ),
    }));
    clearAppearanceErrors(field => field === `quickPrompts.${index}`);
  };

  const addQuickPrompt = (prompt: string) =>
    setDraft(current => ({
      ...current,
      quickPrompts: [...current.quickPrompts, prompt],
    }));

  // Rows shift up, so errors tied to their positions no longer apply.
  const removeQuickPrompt = (index: number) => {
    setDraft(current => ({
      ...current,
      quickPrompts: current.quickPrompts.filter((_, i) => i !== index),
    }));
    clearAppearanceErrors(field => field.startsWith('quickPrompts.'));
  };

  const updatePopularPick = (
    index: number,
    key: keyof PromptPill,
    value: string,
  ) => {
    setDraft(current => ({
      ...current,
      cartPopularPicks: current.cartPopularPicks.map((pick, i) =>
        i === index ? { ...pick, [key]: value } : pick,
      ),
    }));
    clearAppearanceErrors(
      field => field === `cartPopularPicks.${index}.${key}`,
    );
  };

  const addPopularPick = (pick: PromptPill) =>
    setDraft(current => ({
      ...current,
      cartPopularPicks: [...current.cartPopularPicks, pick],
    }));

  const removePopularPick = (index: number) => {
    setDraft(current => ({
      ...current,
      cartPopularPicks: current.cartPopularPicks.filter((_, i) => i !== index),
    }));
    clearAppearanceErrors(field => field.startsWith('cartPopularPicks.'));
  };

  const resetThemeColors = () => {
    setDraft(current => ({
      ...current,
      colors: { ...current.colors, [theme]: {} },
    }));
    clearAppearanceErrors(field => field.startsWith(`${theme}.`));
  };

  const discardAppearanceChanges = () => {
    setDraft(appearance);
    setAppearanceErrors({});
  };

  const onUpdateAppearance = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validateAppearance(draft);
    setAppearanceErrors(errors);

    const invalidFields = Object.keys(errors) as AppearanceField[];
    if (invalidFields.length) {
      const tabs = new Set(invalidFields.map(tabForField));
      if (!tabs.has(editorTab)) {
        setEditorTab(EDITOR_TABS.find(({ id }) => tabs.has(id))!.id);
      }
      // Show the other theme's palette when only its colors are invalid.
      const otherTheme = theme === 'light' ? 'dark' : 'light';
      const inTheme = (name: Theme) =>
        invalidFields.some(field => field.startsWith(`${name}.`));
      if (!inTheme(theme) && inTheme(otherTheme)) setTheme(otherTheme);
      toast.error('Fix the highlighted fields to update the appearance.');
      return;
    }

    const normalized = normalizeAppearance(draft);
    setDraft(normalized);
    setAppearance(normalized);
    toast.success('Appearance updated');
  };

  const tabsWithErrors = new Set(
    (Object.keys(appearanceErrors) as AppearanceField[]).map(tabForField),
  );

  const previewColors = resolvePreviewColors(theme, draft.colors[theme]);
  const previewLogoUrl = logoUrlError(draft.logoUrl)
    ? appearance.logoUrl
    : draft.logoUrl.trim();
  const previewRadius = borderRadiusError(draft.borderRadius)
    ? toSdkRadius(appearance.borderRadius)
    : toSdkRadius(draft.borderRadius);

  return (
    <>
      <NavBar standalone />

      <section className="mx-auto max-w-screen-2xl px-4 pb-32 sm:px-6 lg:px-8">
        <header className=" flex flex-col items-center text-center">
          <div className="mb-4 flex items-center gap-2">
            <MoneyHashLogo className="h-9 w-9" />
            <span className="text-3xl font-bold">Agentic Commerce</span>
          </div>
          <h1 className="-mt-2 text-3xl font-medium">Interactive Demo</h1>
        </header>

        <div className="mt-10 grid grid-cols-1 items-start gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
          <Card className="lg:sticky lg:top-20">
            <div className="flex flex-col gap-4 p-6">
              <div className="space-y-1.5">
                <CardTitle className="text-base">Chat session</CardTitle>
                <CardDescription>
                  Issued for the customer with your account API key. It is saved
                  in this browser, so the widget comes back after a refresh.
                </CardDescription>
              </div>
              <Input
                id="api-key"
                label="Account API Key"
                value={settings.apiKey}
                onChange={e => updateSetting('apiKey')(e.target.value)}
                containerClassName={cn(
                  !settings.apiKey &&
                    'rounded ring-2 ring-primary/60 animate-pulse',
                )}
              />
              <Input
                id="public-api-key"
                label="Public Account API Key"
                value={settings.publicApiKey}
                onChange={e => updateSetting('publicApiKey')(e.target.value)}
                containerClassName={cn(
                  !settings.publicApiKey &&
                    'rounded ring-2 ring-primary/60 animate-pulse',
                )}
              />
              <Input
                id="customer-id"
                label="Customer ID"
                value={settings.customerId}
                onChange={e => updateSetting('customerId')(e.target.value)}
                containerClassName={cn(
                  !settings.customerId &&
                    'rounded ring-2 ring-primary/60 animate-pulse',
                )}
              />

              {session ? (
                <div className="rounded-md bg-muted/60 p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-medium">
                      <span
                        aria-hidden
                        className={cn(
                          'h-2 w-2 rounded-full',
                          sessionIsStale ? 'bg-amber-500' : 'bg-emerald-500',
                        )}
                      />
                      Active session
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(session.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-2 break-all font-mono text-xs text-muted-foreground">
                    {session.chatSession}
                  </p>
                  <dl className="mt-2 text-xs">
                    <dt className="text-muted-foreground">Customer</dt>
                    <dd className="break-all">{session.customerId}</dd>
                  </dl>
                  {sessionIsStale && (
                    <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                      The fields above changed. Create a new session to use
                      them.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No session yet. Create one to load the chat widget.
                </p>
              )}

              <div className="flex gap-2">
                <Button
                  className="flex-1"
                  disabled={isCreatingSession}
                  onClick={onCreateSession}
                >
                  {isCreatingSession && 'Creating…'}
                  {!isCreatingSession &&
                    (session ? 'Create new session' : 'Create session')}
                </Button>
                {session && (
                  <Button variant="outline" onClick={onClearSession}>
                    Remove
                  </Button>
                )}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Payments in the chat go through the agentic sample merchant, so
                they work only for the account and customer it is set up with.
              </p>
            </div>

            <div className="flex flex-col gap-4 border-t p-6">
              <div className="space-y-1.5">
                <CardTitle className="text-base">Widget controls</CardTitle>
                {!session && (
                  <CardDescription>
                    Create a session to load the widget.
                  </CardDescription>
                )}
              </div>
              <ControlRow label="Visibility">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  disabled={!session}
                  value={isVisible ? 'shown' : 'hidden'}
                  onValueChange={value =>
                    value &&
                    runOnWidget(widget =>
                      value === 'shown' ? widget.show() : widget.hide(),
                    )
                  }
                >
                  <ToggleGroupItem value="shown" className="px-3">
                    Show
                  </ToggleGroupItem>
                  <ToggleGroupItem value="hidden" className="px-3">
                    Hide
                  </ToggleGroupItem>
                </ToggleGroup>
              </ControlRow>
              <ControlRow label="Panel">
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!session}
                    onClick={() => runOnWidget(widget => widget.open())}
                  >
                    Open
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!session}
                    onClick={() => runOnWidget(widget => widget.close())}
                  >
                    Close
                  </Button>
                </div>
              </ControlRow>
              <ControlRow label="Theme">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  disabled={!session}
                  value={theme}
                  onValueChange={value => value && setTheme(value as Theme)}
                >
                  <ToggleGroupItem value="light" className="px-3">
                    Light
                  </ToggleGroupItem>
                  <ToggleGroupItem value="dark" className="px-3">
                    Dark
                  </ToggleGroupItem>
                </ToggleGroup>
              </ControlRow>
            </div>
          </Card>

          <Card>
            <form noValidate onSubmit={onUpdateAppearance}>
              {/* Stays under the fixed navbar, so Update is always in reach. */}
              <div className="sticky top-[60px] z-20 flex items-center justify-between gap-3 rounded-t-xl border-b bg-card px-6 py-4">
                <div className="min-w-0">
                  <CardTitle className="text-base">Appearance</CardTitle>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span
                      aria-hidden
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        hasAppearanceChanges
                          ? 'bg-amber-500'
                          : 'bg-emerald-500',
                      )}
                    />
                    {hasAppearanceChanges
                      ? 'Not applied yet'
                      : 'Applied to the widget'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {hasAppearanceChanges && (
                    <Button
                      variant="outline"
                      onClick={discardAppearanceChanges}
                    >
                      Discard
                    </Button>
                  )}
                  <Button type="submit" disabled={!hasAppearanceChanges}>
                    Update
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 p-6 xl:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start">
                <div className="order-2 flex min-w-0 flex-col gap-5 xl:order-1">
                  <CardDescription>
                    Starts from the MoneyHash defaults. Colors you leave at
                    their default follow the ones you change. Click Update to
                    apply your changes to the widget.
                  </CardDescription>

                  <div
                    role="tablist"
                    aria-label="Appearance settings"
                    className="flex gap-5 border-b"
                  >
                    {EDITOR_TABS.map(({ id, label }) => (
                      <button
                        key={id}
                        id={`appearance-tab-${id}`}
                        type="button"
                        role="tab"
                        aria-selected={editorTab === id}
                        aria-controls="appearance-panel"
                        onClick={() => setEditorTab(id)}
                        className={cn(
                          '-mb-px flex items-center gap-1.5 border-b-2 pb-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                          editorTab === id
                            ? 'border-foreground font-medium text-foreground'
                            : 'border-transparent text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {label}
                        {tabsWithErrors.has(id) && (
                          <span
                            aria-label="has errors"
                            className="h-1.5 w-1.5 rounded-full bg-red-500"
                          />
                        )}
                      </button>
                    ))}
                  </div>

                  <div
                    id="appearance-panel"
                    role="tabpanel"
                    aria-labelledby={`appearance-tab-${editorTab}`}
                  >
                    {editorTab === 'branding' && (
                      <div className="flex flex-col gap-4">
                        <Input
                          id="assistant-name"
                          label="Assistant name"
                          value={draft.assistantName}
                          onChange={e => updateAssistantName(e.target.value)}
                        />
                        <div>
                          <Input
                            id="logo-url"
                            label="Logo URL"
                            type="url"
                            inputMode="url"
                            value={draft.logoUrl}
                            isError={Boolean(appearanceErrors.logoUrl)}
                            onChange={e => updateLogoUrl(e.target.value)}
                          />
                          <FieldError message={appearanceErrors.logoUrl} />
                          {!appearanceErrors.logoUrl &&
                            previewLogoUrl !== '' &&
                            previewLogoUrl === brokenLogoUrl && (
                              <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                                This image didn&apos;t load, so the preview
                                shows the MoneyHash logo. Check that the URL
                                points to an image.
                              </p>
                            )}
                        </div>
                        <div>
                          <Input
                            id="border-radius"
                            label="Border radius (px or any CSS length)"
                            value={draft.borderRadius}
                            isError={Boolean(appearanceErrors.borderRadius)}
                            onChange={e => updateBorderRadius(e.target.value)}
                          />
                          <FieldError message={appearanceErrors.borderRadius} />
                        </div>
                      </div>
                    )}

                    {editorTab === 'colors' && (
                      <div className="flex flex-col gap-4">
                        <div className="flex items-center justify-between gap-2">
                          <ToggleGroup
                            type="single"
                            variant="outline"
                            size="sm"
                            value={theme}
                            onValueChange={value =>
                              value && setTheme(value as Theme)
                            }
                          >
                            <ToggleGroupItem value="light" className="px-3">
                              Light
                            </ToggleGroupItem>
                            <ToggleGroupItem value="dark" className="px-3">
                              Dark
                            </ToggleGroupItem>
                          </ToggleGroup>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={resetThemeColors}
                          >
                            Reset {theme} colors
                          </Button>
                        </div>
                        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                          {COLOR_FIELDS.map(({ key, label }) => (
                            <ColorField
                              key={`${theme}-${key}`}
                              id={`${theme}-${key}`}
                              label={label}
                              value={
                                draft.colors[theme][key] ??
                                DEFAULT_COLORS[theme][key]
                              }
                              error={appearanceErrors[`${theme}.${key}`]}
                              onChange={value => updateColor(key, value)}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {editorTab === 'prompts' && (
                      <div className="flex flex-col gap-7">
                        <QuickPromptList
                          prompts={draft.quickPrompts}
                          errorAt={index =>
                            appearanceErrors[`quickPrompts.${index}`]
                          }
                          onChange={updateQuickPrompt}
                          onRemove={removeQuickPrompt}
                          onAdd={addQuickPrompt}
                          onFocus={() => setPreviewView('welcome')}
                        />
                        <PopularPickList
                          picks={draft.cartPopularPicks}
                          errorAt={(index, key) =>
                            appearanceErrors[`cartPopularPicks.${index}.${key}`]
                          }
                          onChange={updatePopularPick}
                          onRemove={removePopularPick}
                          onAdd={addPopularPick}
                          onFocus={() => setPreviewView('cart')}
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="order-1 flex flex-col gap-2.5 xl:sticky xl:top-[148px] xl:order-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm text-muted-foreground">
                      Preview
                    </span>
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      size="sm"
                      value={previewView}
                      onValueChange={value =>
                        value && setPreviewView(value as PreviewView)
                      }
                    >
                      <ToggleGroupItem value="conversation" className="px-2.5">
                        Chat
                      </ToggleGroupItem>
                      <ToggleGroupItem value="welcome" className="px-2.5">
                        Empty chat
                      </ToggleGroupItem>
                      <ToggleGroupItem value="cart" className="px-2.5">
                        Empty cart
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </div>
                  <WidgetPreview
                    view={previewView}
                    quickPrompts={draft.quickPrompts
                      .map(prompt => prompt.trim())
                      .filter(Boolean)}
                    popularPicks={draft.cartPopularPicks
                      .map(({ label }) => label.trim())
                      .filter(Boolean)}
                    colors={previewColors}
                    radius={previewRadius}
                    assistantName={
                      draft.assistantName.trim() || DEFAULT_ASSISTANT_NAME
                    }
                    logoUrl={
                      previewLogoUrl === brokenLogoUrl ? '' : previewLogoUrl
                    }
                    onLogoError={() => setBrokenLogoUrl(previewLogoUrl)}
                  />
                </div>
              </div>
            </form>
          </Card>
        </div>
      </section>
    </>
  );
}

function ControlRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

type PreviewView = 'conversation' | 'welcome' | 'cart';

/**
 * A scaled-down chat panel and launcher painted with the draft palette, on a
 * stand-in for the merchant's page. Mirrors how the widget fills in colors the
 * merchant left at their default.
 */
function WidgetPreview({
  view,
  quickPrompts,
  popularPicks,
  colors,
  radius,
  assistantName,
  logoUrl,
  onLogoError,
}: {
  view: PreviewView;
  quickPrompts: string[];
  popularPicks: string[];
  colors: PreviewColors;
  radius: string;
  assistantName: string;
  logoUrl: string;
  onLogoError: () => void;
}) {
  // Same treatment as the widget: the image fills its circle.
  const logo = (iconClassName: string) =>
    logoUrl ? (
      <img
        src={logoUrl}
        alt=""
        onError={onLogoError}
        className="h-full w-full rounded-full object-cover"
      />
    ) : (
      <MoneyHashLogo
        className={cn('rounded-none text-current', iconClassName)}
      />
    );

  const palette = {
    '--w-background': colors.background,
    '--w-foreground': colors.foreground,
    '--w-primary': colors.primary,
    '--w-primary-foreground': colors.primaryForeground,
    '--w-muted': colors.muted,
    '--w-muted-foreground': colors.mutedForeground,
    '--w-border': colors.border,
    '--w-launcher-border': colors.launcherBorder,
    '--w-success': colors.success,
  } as CSSProperties;
  const bubble = { borderRadius: `calc(${radius} * 1.6)` };

  return (
    <div
      style={palette}
      className="relative h-[540px] overflow-hidden rounded-lg border bg-muted/40"
    >
      <div aria-hidden className="hidden flex-col gap-3 p-6 sm:flex xl:hidden">
        <div className="h-3 w-24 rounded-full bg-foreground/10" />
        <div className="mt-3 h-7 w-56 rounded-md bg-foreground/[0.07]" />
        <div className="h-3 w-64 rounded-full bg-foreground/[0.06]" />
        <div className="h-3 w-48 rounded-full bg-foreground/[0.06]" />
        <div className="mt-4 flex gap-3">
          <div className="h-24 w-24 rounded-md bg-foreground/[0.06]" />
          <div className="h-24 w-24 rounded-md bg-foreground/[0.06]" />
        </div>
      </div>

      <div
        aria-hidden
        style={{ borderRadius: `calc(${radius} * 1.8)` }}
        className="absolute bottom-[76px] right-4 flex w-[calc(100%-2rem)] max-w-[360px] flex-col overflow-hidden border border-[color:var(--w-border)] bg-[color:var(--w-background)] text-sm text-[color:var(--w-foreground)] shadow-xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[color:var(--w-border)] px-3.5 py-3">
          <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[color:color-mix(in_oklch,var(--w-primary)_10%,transparent)] text-[color:var(--w-primary)]">
            {logo('h-4 w-4')}
            <span className="absolute -bottom-px -right-px h-2.5 w-2.5 rounded-full border-2 border-[color:var(--w-background)] bg-[color:var(--w-success)]" />
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-semibold">
              {assistantName}
            </span>
            <span className="block text-xs text-[color:var(--w-muted-foreground)]">
              Powered by MoneyHash
            </span>
          </span>
        </div>
        {view === 'cart' && (
          <div className="flex h-[382px] flex-col">
            <div className="flex items-center gap-2 border-b border-[color:var(--w-border)] px-3.5 py-2.5 font-semibold">
              <ArrowLeft className="h-3.5 w-3.5" />
              Your Cart
            </div>
            <div className="flex flex-1 flex-col items-center justify-center overflow-hidden px-3.5 text-center">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-[color:var(--w-primary)] text-[color:var(--w-primary-foreground)] shadow-md">
                <ShoppingBag className="h-4 w-4" />
              </span>
              <p className="mt-3 font-semibold">Your cart is wide open</p>
              <p className="text-xs text-[color:var(--w-muted-foreground)]">
                Nothing tucked inside yet.
              </p>
              {popularPicks.length > 0 && (
                <>
                  <div className="mt-4 flex w-full items-center gap-2">
                    <span className="h-px flex-1 bg-[color:var(--w-border)]" />
                    <span className="text-[11px] font-medium uppercase tracking-wider text-[color:var(--w-muted-foreground)]">
                      Popular picks
                    </span>
                    <span className="h-px flex-1 bg-[color:var(--w-border)]" />
                  </div>
                  <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                    {popularPicks.map(label => (
                      <span
                        key={label}
                        className="max-w-full truncate rounded-full border border-[color:var(--w-border)] px-2.5 py-1 text-xs"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
        {view === 'welcome' && (
          <div className="flex h-[330px] flex-col items-center overflow-hidden px-3.5 pt-5 text-center">
            <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[color:var(--w-primary)] text-[color:var(--w-primary-foreground)] ring-[6px] ring-[color:color-mix(in_oklch,var(--w-primary)_12%,transparent)]">
              {logo('h-4 w-4')}
            </span>
            <p className="mt-3 font-semibold">Hi there 👋</p>
            <p className="text-xs text-[color:var(--w-muted-foreground)]">
              You are now speaking with{' '}
              <span className="font-medium text-[color:var(--w-foreground)]">
                {assistantName}
              </span>
              .
            </p>
            {quickPrompts.length > 0 && (
              <>
                <p className="mt-3 text-[11px] font-medium uppercase tracking-wider text-[color:var(--w-muted-foreground)]">
                  Try asking
                </p>
                <div className="mt-1.5 flex flex-wrap justify-center gap-1.5">
                  {quickPrompts.map(prompt => (
                    <span
                      key={prompt}
                      className="max-w-full truncate rounded-full border border-[color:var(--w-border)] px-2.5 py-1 text-xs"
                    >
                      {prompt}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {view === 'conversation' && (
          <div className="flex h-[330px] flex-col gap-2 overflow-hidden px-3.5 py-4">
            <p
              style={bubble}
              className="max-w-[85%] self-start bg-[color:var(--w-muted)] px-3 py-2"
            >
              Hi there 👋 How can I help?
            </p>
            <p
              style={bubble}
              className="max-w-[85%] self-end bg-[color:var(--w-primary)] px-3 py-2 text-[color:var(--w-primary-foreground)]"
            >
              Show me bags you have
            </p>
            <p
              style={bubble}
              className="max-w-[85%] self-start bg-[color:var(--w-muted)] px-3 py-2"
            >
              Here are the bags we have right now.
            </p>
          </div>
        )}
        {view !== 'cart' && (
          <div
            style={bubble}
            className="mx-3 mb-3 flex items-center justify-between border border-[color:var(--w-border)] py-2 pl-3 pr-2 text-[color:var(--w-muted-foreground)]"
          >
            Search or ask a question
            <span className="grid h-6 w-6 place-items-center rounded-full bg-[color:var(--w-primary)] text-[color:var(--w-primary-foreground)]">
              <ArrowUp className="h-3.5 w-3.5" />
            </span>
          </div>
        )}
      </div>

      <span
        aria-hidden
        className="absolute bottom-4 right-4 grid h-12 w-12 place-items-center overflow-hidden rounded-full border-2 border-[color:var(--w-launcher-border)] bg-[color:var(--w-background)] text-[color:var(--w-foreground)] shadow-lg"
      >
        {logo('h-6 w-6')}
      </span>
    </div>
  );
}

const ROW_INPUT =
  'h-10 w-full min-w-0 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground/70 focus:bg-muted/50';

function EditorSection({
  title,
  description,
  onFocus,
  children,
}: {
  title: string;
  description: string;
  onFocus: () => void;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2.5" onFocus={onFocus}>
      <div className="space-y-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
      </div>
      <div className="divide-y overflow-hidden rounded-md border">
        {children}
      </div>
    </section>
  );
}

function RowButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid h-8 w-8 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function RowErrors({ messages }: { messages: (string | undefined)[] }) {
  const shown = messages.filter(Boolean);
  return shown.length ? (
    <div className="space-y-0.5 px-3 pb-2">
      {shown.map(message => (
        <p key={message} className="text-xs text-red-500">
          {message}
        </p>
      ))}
    </div>
  ) : null;
}

const isListed = (values: string[], value: string) =>
  values.some(item => item.trim().toLowerCase() === value.toLowerCase());

/** Prompts as an editable list: edit in place, type in the last row and press Enter to add. */
function QuickPromptList({
  prompts,
  errorAt,
  onChange,
  onRemove,
  onAdd,
  onFocus,
}: {
  prompts: string[];
  errorAt: (index: number) => string | undefined;
  onChange: (index: number, value: string) => void;
  onRemove: (index: number) => void;
  onAdd: (prompt: string) => void;
  onFocus: () => void;
}) {
  const [pending, setPending] = useState('');
  const [pendingError, setPendingError] = useState<string>();

  const add = () => {
    const prompt = pending.trim();
    if (prompt === '') return;
    if (isListed(prompts, prompt)) {
      setPendingError('Already in the list.');
      return;
    }
    onAdd(prompt);
    setPending('');
  };

  return (
    <EditorSection
      title="Quick prompts"
      description="Suggestions under “Try asking” when the chat is empty."
      onFocus={onFocus}
    >
      {prompts.map((prompt, index) => {
        const error = errorAt(index);
        return (
          // Rows have no identity of their own besides their position.
          // eslint-disable-next-line react/no-array-index-key
          <div key={index} className={cn(error && 'bg-red-500/5')}>
            <div className="flex items-center pr-1">
              <input
                aria-label={`Quick prompt ${index + 1}`}
                aria-invalid={Boolean(error)}
                value={prompt}
                onChange={e => onChange(index, e.target.value)}
                className={ROW_INPUT}
              />
              <RowButton
                label={`Remove quick prompt ${index + 1}`}
                onClick={() => onRemove(index)}
              >
                <X className="h-3.5 w-3.5" />
              </RowButton>
            </div>
            <RowErrors messages={[error]} />
          </div>
        );
      })}
      <div className="bg-muted/30">
        <div className="flex items-center pr-1">
          <input
            aria-label="New quick prompt"
            placeholder="Add a prompt and press Enter"
            value={pending}
            onChange={e => {
              setPending(e.target.value);
              setPendingError(undefined);
            }}
            onKeyDown={e => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              add();
            }}
            className={ROW_INPUT}
          />
          <RowButton
            label="Add quick prompt"
            disabled={pending.trim() === ''}
            onClick={add}
          >
            <Plus className="h-4 w-4" />
          </RowButton>
        </div>
        <RowErrors messages={[pendingError]} />
      </div>
    </EditorSection>
  );
}

const PICK_COLUMNS = 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2.25rem]';

/** Label + message pairs as a small table; the last row adds a new pair. */
function PopularPickList({
  picks,
  errorAt,
  onChange,
  onRemove,
  onAdd,
  onFocus,
}: {
  picks: PromptPill[];
  errorAt: (index: number, key: keyof PromptPill) => string | undefined;
  onChange: (index: number, key: keyof PromptPill, value: string) => void;
  onRemove: (index: number) => void;
  onAdd: (pick: PromptPill) => void;
  onFocus: () => void;
}) {
  const [pending, setPending] = useState<PromptPill>({ label: '', prompt: '' });
  const [pendingError, setPendingError] = useState<string>();
  const labelRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLInputElement>(null);

  const updatePending = (key: keyof PromptPill, value: string) => {
    setPending(current => ({ ...current, [key]: value }));
    setPendingError(undefined);
  };

  // Enter moves to whichever half is still empty, then adds the pair.
  const add = () => {
    const label = pending.label.trim();
    const prompt = pending.prompt.trim();
    if (label === '') {
      labelRef.current?.focus();
      return;
    }
    if (
      isListed(
        picks.map(pick => pick.label),
        label,
      )
    ) {
      setPendingError('A suggestion with this label is already in the list.');
      labelRef.current?.focus();
      return;
    }
    if (prompt === '') {
      promptRef.current?.focus();
      return;
    }
    onAdd({ label, prompt });
    setPending({ label: '', prompt: '' });
    labelRef.current?.focus();
  };

  const addOnEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    add();
  };

  return (
    <EditorSection
      title="Cart suggestions"
      description="Pills under “Popular picks” when the cart is empty. Tapping one sends its message to the assistant."
      onFocus={onFocus}
    >
      <div
        className={cn(
          PICK_COLUMNS,
          'bg-muted/40 text-xs font-medium text-muted-foreground',
        )}
      >
        <span className="px-3 py-2">Label</span>
        <span className="border-l px-3 py-2">Message it sends</span>
        <span />
      </div>
      {picks.map(({ label, prompt }, index) => {
        const labelError = errorAt(index, 'label');
        const promptError = errorAt(index, 'prompt');
        return (
          // eslint-disable-next-line react/no-array-index-key
          <div
            key={index}
            className={cn((labelError || promptError) && 'bg-red-500/5')}
          >
            <div className={cn(PICK_COLUMNS, 'items-center')}>
              <input
                aria-label={`Suggestion ${index + 1} label`}
                aria-invalid={Boolean(labelError)}
                value={label}
                onChange={e => onChange(index, 'label', e.target.value)}
                className={cn(ROW_INPUT, labelError && 'bg-red-500/10')}
              />
              <input
                aria-label={`Suggestion ${index + 1} message`}
                aria-invalid={Boolean(promptError)}
                value={prompt}
                onChange={e => onChange(index, 'prompt', e.target.value)}
                className={cn(
                  ROW_INPUT,
                  'border-l',
                  promptError && 'bg-red-500/10',
                )}
              />
              <RowButton
                label={`Remove suggestion ${index + 1}`}
                onClick={() => onRemove(index)}
              >
                <X className="h-3.5 w-3.5" />
              </RowButton>
            </div>
            <RowErrors
              messages={[
                labelError && `Label: ${labelError}`,
                promptError && `Message: ${promptError}`,
              ]}
            />
          </div>
        );
      })}
      <div className="bg-muted/30">
        <div className={cn(PICK_COLUMNS, 'items-center')}>
          <input
            ref={labelRef}
            aria-label="New suggestion label"
            placeholder="New label"
            value={pending.label}
            onChange={e => updatePending('label', e.target.value)}
            onKeyDown={addOnEnter}
            className={ROW_INPUT}
          />
          <input
            ref={promptRef}
            aria-label="New suggestion message"
            placeholder="Message, then press Enter"
            value={pending.prompt}
            onChange={e => updatePending('prompt', e.target.value)}
            onKeyDown={addOnEnter}
            className={cn(ROW_INPUT, 'border-l')}
          />
          <RowButton
            label="Add suggestion"
            disabled={!pending.label.trim() || !pending.prompt.trim()}
            onClick={add}
          >
            <Plus className="h-4 w-4" />
          </RowButton>
        </div>
        <RowErrors messages={[pendingError]} />
      </div>
    </EditorSection>
  );
}

function FieldError({ message }: { message?: string }) {
  return message ? (
    <p className="mt-1 text-xs text-red-500">{message}</p>
  ) : null;
}

function ColorField({
  id,
  label,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        {/* The swatch paints any CSS color; the native picker only reads hex,
            so it sits invisibly on top to open the picker. */}
        <span className="relative h-10 w-10 shrink-0 rounded-sm border border-input p-1 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
          <span
            aria-hidden
            className="block h-full w-full rounded-[3px]"
            style={{ background: colorError(value) ? 'transparent' : value }}
          />
          <input
            type="color"
            aria-label={`${label} color picker`}
            value={HEX_COLOR.test(value) ? value.slice(0, 7) : '#000000'}
            onChange={e => onChange(e.target.value)}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </span>
        <Input
          id={id}
          label={label}
          value={value}
          isError={Boolean(error)}
          onChange={e => onChange(e.target.value)}
          containerClassName="flex-1"
        />
      </div>
      <FieldError message={error} />
    </div>
  );
}
