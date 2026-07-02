/**
 * MTI – Auth Context
 *
 * Provides the authenticated user object to the entire app.
 * Handles:
 * – Initial session hydration on mount (GET /api/auth/me)
 * – Token refresh on 401 (via refresh cookie)
 * – Login / logout state transitions
 * – Role-based redirect guards
 */

'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from 'react';
import { useRouter } from 'next/router';
import { authApi, User, ApiError } from '../lib/api';

// ── Context shape ─────────────────────────────────────────────

interface AuthContextValue {
  user:       User | null;
  loading:    boolean;
  logout:     () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// ── Provider ──────────────────────────────────────────────────

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser]       = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const refreshUser = useCallback(async (): Promise<void> => {
    try {
      const { user: me } = await authApi.me();
      setUser(me);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // Try refreshing with the refresh token cookie
        try {
          await authApi.refresh();
          const { user: me } = await authApi.me();
          setUser(me);
        } catch {
          setUser(null);
        }
      } else {
        setUser(null);
      }
    }
  }, []);

  // Hydrate session on mount
  useEffect(() => {
    void refreshUser().finally(() => setLoading(false));
  }, [refreshUser]);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      void router.push('/login');
    }
  }, [router]);

  return (
    <AuthContext.Provider value={{ user, loading, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

// ── Hook ──────────────────────────────────────────────────────

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

// ── Role guard hook ───────────────────────────────────────────

/**
 * Redirects to /login if not authenticated,
 * or to /dashboard if the user has the wrong role.
 */
export function useRequireRole(
  allowedRoles: Array<'RETAILER' | 'WHOLESALER' | 'SUPER_ADMIN'>,
): { user: User | null; loading: boolean } {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      void router.push(`/login?redirect=${encodeURIComponent(router.asPath)}`);
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      // Wrong role – redirect to their correct dashboard
      const dest = user.role === 'SUPER_ADMIN' ? '/admin' : '/dashboard';
      void router.push(dest);
    }
  }, [user, loading, allowedRoles, router]);

  return { user, loading };
}
