import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_HINT_COOKIE } from '@/lib/auth/constants';

/**
 * Sends signed-out visitors to the sign-in page before a protected page renders.
 * It only looks for the session hint cookie; the services check every request
 * for real, and each area checks the role once the session is restored.
 */
export function proxy(request: NextRequest) {
  if (request.cookies.has(SESSION_HINT_COOKIE)) return NextResponse.next();

  const signIn = request.nextUrl.clone();
  signIn.pathname = '/login';
  signIn.search = '';
  signIn.searchParams.set('next', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(signIn);
}

export const config = {
  matcher: ['/checkout', '/orders/:path*', '/partner/:path*', '/courier/:path*', '/admin/:path*'],
};
