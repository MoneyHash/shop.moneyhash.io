import { lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import App from '@/App';
import '@/index.css';
import IntegrationGuide from '@/pages/integrationGuide';

// Lazy so the shop's MoneyHash setup (`@/utils/moneyHash`, loaded by Home) never
// runs on the standalone test pages — each of those configures its own env.
const Home = lazy(() => import('@/pages/home'));
const Checkout = lazy(() => import('@/pages/checkout'));
const Order = lazy(() => import('@/pages/order'));
const ApplePay = lazy(() => import('@/pages/apple-pay'));
const GooglePay = lazy(() => import('@/pages/google-pay'));
const SamsungPay = lazy(() => import('@/pages/samsung-pay'));
const Subscriptions = lazy(() => import('@/pages/subscriptions'));
const AgenticCommerce = lazy(() => import('@/pages/agentic-commerce'));

const router = createBrowserRouter([
  {
    path: '/',
    element: <App />,
    children: [
      {
        index: true,
        element: <Home />,
      },
      {
        path: '/checkout',
        element: <Checkout />,
      },
      {
        path: '/checkout/order',
        element: <Order />,
      },
      {
        path: '/integration-guide',
        element: <IntegrationGuide />,
      },
      {
        path: '/apple-pay',
        element: <ApplePay />,
      },
      {
        path: '/google-pay',
        element: <GooglePay />,
      },
      {
        path: '/samsung-pay',
        element: <SamsungPay />,
      },
      {
        path: '/subscriptions',
        element: <Subscriptions />,
      },
      {
        path: '/agentic-commerce',
        element: <AgenticCommerce />,
      },
    ],
  },
]);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <RouterProvider router={router} />,
);
