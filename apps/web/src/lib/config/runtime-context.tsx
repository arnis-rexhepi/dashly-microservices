'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { PublicRuntimeConfig } from './runtime';

const RuntimeConfigContext = createContext<PublicRuntimeConfig | null>(null);

/** Hands the server-read settings to client components. */
export function RuntimeConfigProvider({
  value,
  children,
}: {
  value: PublicRuntimeConfig;
  children: ReactNode;
}) {
  return <RuntimeConfigContext.Provider value={value}>{children}</RuntimeConfigContext.Provider>;
}

export function useRuntimeConfig(): PublicRuntimeConfig {
  const value = useContext(RuntimeConfigContext);
  if (!value) throw new Error('useRuntimeConfig must be used inside RuntimeConfigProvider');
  return value;
}
