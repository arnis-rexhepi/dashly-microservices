import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { MessagePage } from '@/components/layout/page';
import { Button } from '@/components/ui/button';

/** Shown for any address that matches no page. */
export default function NotFound() {
  return (
    <main id="main">
      <MessagePage
        fullScreen
        top={<Logo />}
        eyebrow="404"
        title="This page took a wrong turn"
        actions={
          <Button asChild>
            <Link href="/">Back to restaurants</Link>
          </Button>
        }
      >
        The address may be mistyped, or the page moved. The kitchens are all still where they were.
      </MessagePage>
    </main>
  );
}
