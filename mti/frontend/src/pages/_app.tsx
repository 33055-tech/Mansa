/**
 * MTI – Next.js App Shell
 *
 * Wraps every page with:
 * – Global CSS (Tailwind)
 * – Leaflet CSS (loaded only once, required for map rendering)
 * – Toast notifications (react-hot-toast)
 * – Auth context (user session hydration)
 */

import type { AppProps } from 'next/app';
import { Toaster } from 'react-hot-toast';
import '../styles/globals.css';
import { AuthProvider } from '../context/AuthContext';

// Import Leaflet CSS globally – must be in _app.tsx not in component
// because Leaflet's CSS affects the entire map layer
import 'leaflet/dist/leaflet.css';

export default function MTIApp({ Component, pageProps }: AppProps) {
  return (
    <AuthProvider>
      <Component {...pageProps} />
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            borderRadius: '8px',
            background: '#1e293b',
            color: '#f1f5f9',
            fontSize: '14px',
          },
          success: {
            iconTheme: { primary: '#22c55e', secondary: '#f1f5f9' },
          },
          error: {
            iconTheme: { primary: '#ef4444', secondary: '#f1f5f9' },
          },
        }}
      />
    </AuthProvider>
  );
}
