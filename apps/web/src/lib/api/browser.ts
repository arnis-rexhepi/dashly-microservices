import { SESSION_HINT_COOKIE, SessionStore } from '@/lib/auth/session-store';
import { createApiClient } from './client';

function hasSessionHint(): boolean {
  if (typeof document === 'undefined') return false;
  return document.cookie.split('; ').some((part) => part.startsWith(`${SESSION_HINT_COOKIE}=`));
}

/** The one session store for the browser tab. */
export const sessionStore = new SessionStore({ hasSessionHint });

/** Calls the API through the web app's own `/api` route, which forwards to the gateway. */
export const request = createApiClient({
  baseUrl: '/api',
  getAccessToken: () => sessionStore.getAccessToken(),
  refreshAccessToken: () => sessionStore.refresh(),
});
