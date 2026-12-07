import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiRequest, setUnauthorizedHandler } from '../api/client';
import { tokenStorage } from '../api/storage';
import type { AccountSummary, AuthResponse, Credits, Preferences, User } from '../api/types';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthValue {
  status: Status;
  user: User | null;
  preferences: Preferences | null;
  credits: Credits | null;
  flags: Record<string, boolean>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { email: string; password: string; displayName?: string; invitationCode: string; referralCode?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  savePreferences: (patch: Partial<Preferences>) => Promise<void>;
  setCredits: (credits: Credits) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [credits, setCredits] = useState<Credits | null>(null);
  const [flags, setFlags] = useState<Record<string, boolean>>({});

  const apply = useCallback((summary: AccountSummary) => {
    setUser(summary.user);
    setPreferences(summary.preferences);
    setCredits(summary.credits);
    setFlags(summary.flags);
    setStatus('authenticated');
  }, []);

  const reset = useCallback(() => {
    setUser(null);
    setPreferences(null);
    setCredits(null);
    setFlags({});
    setStatus('anonymous');
  }, []);

  const refresh = useCallback(async () => {
    const token = await tokenStorage.get();
    if (!token) {
      reset();
      return;
    }
    try {
      apply(await apiRequest<AccountSummary>('/auth/me'));
    } catch {
      await tokenStorage.clear();
      reset();
    }
  }, [apply, reset]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void tokenStorage.clear().then(reset);
    });
    void refresh();
    return () => setUnauthorizedHandler(null);
  }, [refresh, reset]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await apiRequest<AuthResponse>('/auth/login', { method: 'POST', body: { email, password } });
      await tokenStorage.set(res.token);
      apply(res);
    },
    [apply]
  );

  const signUp = useCallback(
    async (input: { email: string; password: string; displayName?: string; invitationCode: string; referralCode?: string }) => {
      const res = await apiRequest<AuthResponse>('/auth/register', {
        method: 'POST',
        body: { ...input, acceptTerms: true },
      });
      await tokenStorage.set(res.token);
      apply(res);
    },
    [apply]
  );

  const signOut = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Session déjà expirée côté serveur : on purge localement.
    }
    await tokenStorage.clear();
    reset();
  }, [reset]);

  const savePreferences = useCallback(async (patch: Partial<Preferences>) => {
    const res = await apiRequest<AccountSummary>('/profile/preferences', { method: 'PUT', body: patch });
    setPreferences(res.preferences);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ status, user, preferences, credits, flags, signIn, signUp, signOut, refresh, savePreferences, setCredits }),
    [status, user, preferences, credits, flags, signIn, signUp, signOut, refresh, savePreferences]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth doit être utilisé dans AuthProvider.');
  return ctx;
}
