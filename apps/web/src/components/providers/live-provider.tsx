'use client';

import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from 'react';
import { sessionStore } from '@/lib/api/browser';
import type { LiveEvent } from '@/lib/api/types';
import { useRuntimeConfig } from '@/lib/config/runtime-context';
import { LiveSocket, type LiveStatus } from '@/lib/ws/live-socket';
import { useSession } from './session-provider';

const LiveContext = createContext<LiveSocket | null>(null);

/** Keeps one live-updates connection open while someone is signed in. */
export function LiveProvider({ children }: { children: React.ReactNode }) {
  const { wsUrl } = useRuntimeConfig();
  const { status, user } = useSession();
  const [socket] = useState(
    () =>
      new LiveSocket({
        url: wsUrl,
        getToken: (forceRefresh) =>
          forceRefresh ? sessionStore.refresh() : sessionStore.getFreshAccessToken(),
      }),
  );

  const userId = user?.id;
  useEffect(() => {
    if (status !== 'authenticated' || !userId) return;
    socket.start();
    return () => socket.stop();
  }, [socket, status, userId]);

  return <LiveContext.Provider value={socket}>{children}</LiveContext.Provider>;
}

function useLiveSocket(): LiveSocket {
  const socket = useContext(LiveContext);
  if (!socket) throw new Error('Live hooks must be used inside LiveProvider');
  return socket;
}

/** The connection state, used to fall back to polling while the socket is down. */
export function useLiveStatus(): LiveStatus {
  const socket = useLiveSocket();
  return useSyncExternalStore(
    (listener) => socket.onStatus(listener),
    () => socket.getStatus(),
    () => 'idle' as const,
  );
}

/** Runs `handler` for every event on `topic`. Pass null to listen to nothing. */
export function useLiveTopic(topic: string | null, handler: (event: LiveEvent) => void): void {
  const socket = useLiveSocket();
  const onEvent = useEffectEvent(handler);
  useEffect(() => {
    if (!topic) return;
    return socket.subscribe(topic, (event) => onEvent(event));
  }, [socket, topic]);
}
