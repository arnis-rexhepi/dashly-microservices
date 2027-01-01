'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { sessionStore } from '@/lib/api/browser';
import type { Role, User } from '@/lib/api/types';
import type { SessionState } from '@/lib/auth/session-store';

interface SessionContextValue extends SessionState {
  role: Role | null;
  signIn: (email: string, password: string) => Promise<User>;
  register: typeof sessionStore.register;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const SERVER_STATE: SessionState = { status: 'loading', user: null };

/** Restores the session on load and shares who is signed in with every screen. */
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const state = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getState,
    () => SERVER_STATE,
  );

  useEffect(() => {
    void sessionStore.restore();
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      // Never show one account's cached data to the next one.
      queryClient.clear();
      return sessionStore.signIn(email, password);
    },
    [queryClient],
  );

  const register = useCallback<typeof sessionStore.register>(
    async (input) => {
      queryClient.clear();
      return sessionStore.register(input);
    },
    [queryClient],
  );

  const signOut = useCallback(async () => {
    await sessionStore.signOut();
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo<SessionContextValue>(
    () => ({ ...state, role: state.user?.role ?? null, signIn, register, signOut }),
    [state, signIn, register, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
