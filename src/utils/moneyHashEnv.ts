/* eslint-disable no-console */
import type { Region } from '@moneyhash/js-sdk/headless';

export type MoneyHashEnv = 'production' | 'staging' | 'preprod';

export type TestMode = 'prod' | 'preprod';

const TEST_MODE_KEY = 'test_mode';

declare global {
  interface Window {
    MONEYHASH_IFRAME_URL?: string;
    API_URL?: string;
    MONEYHASH_VAULT_INPUT_IFRAME_URL?: string;
    MONEYHASH_VAULT_API_URL?: string;
    MONEYHASH_CHAT_WIDGET_URL?: string;
  }
}

const SDK_GLOBAL_KEYS = [
  'MONEYHASH_IFRAME_URL',
  'API_URL',
  'MONEYHASH_VAULT_INPUT_IFRAME_URL',
  'MONEYHASH_VAULT_API_URL',
] as const;

type SdkGlobals = Partial<Record<typeof SDK_GLOBAL_KEYS[number], string>>;

// Production is the SDK's built-in default, so it sets no overrides.
const ENV_GLOBALS: Record<MoneyHashEnv, SdkGlobals> = {
  production: {},
  staging: {
    MONEYHASH_IFRAME_URL: 'https://stg-embed.moneyhash.io',
    API_URL: 'https://staging-web.moneyhash.io',
    MONEYHASH_VAULT_INPUT_IFRAME_URL: 'https://vault-staging-form.moneyhash.io',
    MONEYHASH_VAULT_API_URL: 'https://vault-staging.moneyhash.io',
  },
  preprod: {
    MONEYHASH_IFRAME_URL: 'https://preprod-embed.moneyhash.io',
    API_URL: 'https://preprod-web.moneyhash.io',
    MONEYHASH_VAULT_INPUT_IFRAME_URL: 'https://vault-staging-form.moneyhash.io',
    MONEYHASH_VAULT_API_URL: 'https://vault-staging.moneyhash.io',
  },
};

export const isMoneyHashEnv = (env: unknown): env is MoneyHashEnv =>
  typeof env === 'string' && env in ENV_GLOBALS;

// Domains from the `one` repo's checkout_preact/app/.env.preprod-gcp and
// one_vault's vault_form/app/.env.preprod-gcp.
const TEST_MODE_GLOBALS: Record<TestMode, SdkGlobals> = {
  prod: {},
  preprod: {
    MONEYHASH_IFRAME_URL: 'https://embed.cdn-preprod.moneyhash.net',
    API_URL: 'https://api.preprod.moneyhash.net',
    MONEYHASH_VAULT_INPUT_IFRAME_URL:
      'https://vault-form.cdn-preprod.moneyhash.net',
    MONEYHASH_VAULT_API_URL: 'https://api.vault.preprod.moneyhash.net',
  },
};

const isTestMode = (mode: unknown): mode is TestMode =>
  typeof mode === 'string' && mode in TEST_MODE_GLOBALS;

const storedTestMode = localStorage.getItem(TEST_MODE_KEY);
export const testMode: TestMode | null = isTestMode(storedTestMode)
  ? storedTestMode
  : null;

/** Pass as `region` to every `new MoneyHash(...)` that follows `testMode`. */
export const moneyHashRegion: Region | undefined = testMode ? 'sa' : undefined;

/** The MoneyHash API that merchant (secret-key) calls go to, without a path. */
const API_BASE_URLS: Record<MoneyHashEnv, string> = {
  production: 'https://web.moneyhash.io',
  staging: 'https://staging-web.moneyhash.io',
  preprod: 'https://preprod-web.moneyhash.io',
};

const TEST_MODE_API_BASE_URLS: Record<TestMode, string> = {
  prod: 'https://api.sa.moneyhash.io',
  preprod: 'https://api.preprod.moneyhash.net',
};

/**
 * The API base URL per environment, with `path` appended, for creating intents
 * and other secret-key calls. With `testMode` set, every environment maps to
 * the test mode's API so intents land where the SDK looks for them.
 */
export function moneyHashApiUrls(path: string): Record<MoneyHashEnv, string> {
  const urlOf = (env: MoneyHashEnv) =>
    `${
      testMode ? TEST_MODE_API_BASE_URLS[testMode] : API_BASE_URLS[env]
    }${path}`;
  return {
    production: urlOf('production'),
    staging: urlOf('staging'),
    preprod: urlOf('preprod'),
  };
}

const TEST_MODE_VAULT_API_BASE_URLS: Record<TestMode, string> = {
  prod: 'https://vault.sa.moneyhash.io',
  preprod: 'https://api.vault.preprod.moneyhash.net',
};

/**
 * The vault API for URLs handed to third parties, like Apple Pay's token
 * notifications. Outside `testMode` it stays on staging, as before.
 */
export const vaultApiBaseUrl = testMode
  ? TEST_MODE_VAULT_API_BASE_URLS[testMode]
  : 'https://vault-staging.moneyhash.io';

declare global {
  interface Window {
    setTestMode: (mode: TestMode | null) => void;
  }
}

window.setTestMode = mode => {
  if (mode !== null && !isTestMode(mode)) {
    console.error(`Invalid test mode: ${mode}, Allowed "prod" "preprod" null`);
    return;
  }
  if (mode) localStorage.setItem(TEST_MODE_KEY, mode);
  else localStorage.removeItem(TEST_MODE_KEY);
  window.location.reload();
};

if (testMode) {
  console.log(`MoneyHash test mode: ${testMode}`);
}

/**
 * Reads a page's environment from its own localStorage key and points the SDK's
 * `window.*` URL globals at it, or at `testMode` when that is set. Every global
 * is set or cleared, so nothing from another environment leaks in.
 *
 * The SDK shares one communication iframe across all instances and builds it
 * with the URL current when the first instance is created, so call this at
 * module level, BEFORE `new MoneyHash(...)`.
 */
export function loadMoneyHashEnv(
  storageKey: string,
  options: { embedUrl?: string | null } = {},
): MoneyHashEnv {
  const stored = localStorage.getItem(storageKey);
  const env = isMoneyHashEnv(stored) ? stored : 'production';
  setSdkGlobals(
    testMode ? TEST_MODE_GLOBALS[testMode] : ENV_GLOBALS[env],
    options,
  );
  return env;
}

/**
 * Points the SDK's `window.*` URL globals at a fixed environment, for pages
 * without an environment picker. Ignores `testMode`. Same timing rule as
 * `loadMoneyHashEnv`.
 */
export function applyMoneyHashEnv(
  env: MoneyHashEnv,
  options: { embedUrl?: string | null } = {},
) {
  setSdkGlobals(ENV_GLOBALS[env], options);
}

function setSdkGlobals(
  envGlobals: SdkGlobals,
  { embedUrl }: { embedUrl?: string | null },
) {
  const globals: SdkGlobals = {
    ...envGlobals,
    ...(embedUrl ? { MONEYHASH_IFRAME_URL: embedUrl } : {}),
  };
  SDK_GLOBAL_KEYS.forEach(key => {
    const value = globals[key];
    if (value) window[key] = value;
    else delete window[key];
  });
}

/** Persists a page's environment under its own key and reloads to apply it. */
export function storeMoneyHashEnv(storageKey: string, env: string) {
  localStorage.setItem(storageKey, env);
  window.location.reload();
}
