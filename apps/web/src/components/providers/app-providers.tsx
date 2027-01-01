'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Tooltip } from 'radix-ui';
import { useState } from 'react';
import { Toaster } from 'sonner';
import { isApiError } from '@/lib/api/errors';
import type { PublicRuntimeConfig } from '@/lib/config/runtime';
import { RuntimeConfigProvider } from '@/lib/config/runtime-context';
import { LiveProvider } from './live-provider';
import { SessionProvider } from './session-provider';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        // Retrying a 4xx would only repeat the same answer; retry network and server errors.
        retry: (failureCount, error) => {
          if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}

/** Everything client-side the app needs: settings, data cache, session, live updates, toasts. */
export function AppProviders({
  config,
  children,
}: {
  config: PublicRuntimeConfig;
  children: React.ReactNode;
}) {
  const [queryClient] = useState(makeQueryClient);
  return (
    <RuntimeConfigProvider value={config}>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <LiveProvider>
            <Tooltip.Provider delayDuration={300}>{children}</Tooltip.Provider>
          </LiveProvider>
        </SessionProvider>
        <Toaster
          position="bottom-center"
          toastOptions={{
            classNames: {
              toast:
                '!rounded-card !border !border-hairline !bg-ink !text-white !font-sans !shadow-none',
              description: '!text-white/70',
              actionButton: '!bg-brand-strong !text-white',
            },
          }}
        />
      </QueryClientProvider>
    </RuntimeConfigProvider>
  );
}
