import Link from 'next/link';
import { MessagePage } from '@/components/layout/page';
import { Button } from '@/components/ui/button';

/** Shown when a restaurant link points to a kitchen that does not exist. */
export default function RestaurantNotFound() {
  return (
    <MessagePage
      eyebrow="404"
      title="This kitchen is not on Dashly"
      actions={
        <Button asChild>
          <Link href="/">Browse restaurants</Link>
        </Button>
      }
    >
      The link may be old, or the restaurant changed its name. Plenty of others are cooking.
    </MessagePage>
  );
}
