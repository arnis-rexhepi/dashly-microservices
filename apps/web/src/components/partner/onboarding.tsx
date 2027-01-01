'use client';

import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useSession } from '@/components/providers/session-provider';
import { partnerApi } from '@/lib/api/endpoints';
import { applyFieldErrors } from '@/lib/forms';
import { PARTNER_RESTAURANT_KEY } from './partner-context';
import { EMPTY_RESTAURANT, RESTAURANT_FIELD_ALIASES, RestaurantForm } from './restaurant-form';
import { errorMessage } from '@/lib/api/errors';
import { Page, PageHeader } from '@/components/layout/page';

/** First visit of a new partner: set up the restaurant before anything else. */
export function Onboarding() {
  const queryClient = useQueryClient();
  const { user } = useSession();

  return (
    <Page>
      <PageHeader
        eyebrow={`Welcome${user ? `, ${user.name.split(' ')[0]}` : ''}`}
        title="Let’s put your kitchen on the map"
        description="Fill in the basics now; you can add the menu right after and change everything later. Customers will not see the restaurant until it has dishes."
      />
      <div className="mt-10">
        <RestaurantForm
          initial={EMPTY_RESTAURANT}
          submitLabel="Create restaurant"
          onSubmit={async (input, setError) => {
            try {
              const created = await partnerApi.create(input);
              queryClient.setQueryData(PARTNER_RESTAURANT_KEY, created);
              toast.success(`${created.name} is set up. Next: add your menu.`);
              return true;
            } catch (error) {
              if (!applyFieldErrors(error, setError, RESTAURANT_FIELD_ALIASES))
                toast.error(errorMessage(error));
              return false;
            }
          }}
        />
      </div>
    </Page>
  );
}
