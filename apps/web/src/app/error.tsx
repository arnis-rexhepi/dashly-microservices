'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { MessagePage } from '@/components/layout/page';
import { Button } from '@/components/ui/button';

/** Last-resort screen when a page crashes while rendering. */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main id="main">
      <MessagePage
        eyebrow="Something broke"
        title="This page hit a snag"
        actions={
          <>
            <Button onClick={reset}>Try again</Button>
            <Button asChild variant="secondary">
              <Link href="/">Go home</Link>
            </Button>
          </>
        }
      >
        <p>
          It is on our side, not yours. Trying again usually helps; if it keeps happening, send us
          the reference below.
        </p>
        {error.digest ? (
          <code className="mt-4 inline-block rounded bg-sunken px-2 py-1 font-mono text-xs text-ink select-all">
            {error.digest}
          </code>
        ) : null}
      </MessagePage>
    </main>
  );
}
