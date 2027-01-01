'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { toast } from 'sonner';
import { partnerApi } from '@/lib/api/endpoints';
import { applyFieldErrors } from '@/lib/forms';
import { PARTNER_RESTAURANT_KEY, usePartnerRestaurant } from './partner-context';
import { PhotoUpload } from './photo-upload';
import { RESTAURANT_FIELD_ALIASES, RestaurantForm } from './restaurant-form';
import { Page, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';

/** Change the restaurant's profile, address, fees and hours. */
export function PartnerSettings() {
  const restaurant = usePartnerRestaurant();
  const queryClient = useQueryClient();

  return (
    <Page>
      <PageHeader
        title="Settings"
        description={`How ${restaurant.name} appears to customers and couriers.`}
        actions={
          <Button asChild variant="secondary" size="sm">
            <Link href={`/r/${restaurant.slug}`}>View public page</Link>
          </Button>
        }
      />
      <div className="mt-8">
        <RestaurantForm
          key={restaurant.id}
          initial={{
            ...restaurant,
            address: { line: restaurant.address.line, location: restaurant.address.location },
          }}
          submitLabel="Save changes"
          coverPhoto={
            <PhotoUpload
              kind="cover"
              imageUrl={restaurant.imageUrl}
              label={`${restaurant.name} cover`}
              onUpload={async (photo) => {
                queryClient.setQueryData(
                  PARTNER_RESTAURANT_KEY,
                  await partnerApi.uploadCover(photo),
                );
              }}
              onRemove={async () => {
                queryClient.setQueryData(PARTNER_RESTAURANT_KEY, await partnerApi.removeCover());
              }}
            />
          }
          onSubmit={async (input, setError) => {
            try {
              const updated = await partnerApi.update(input);
              queryClient.setQueryData(PARTNER_RESTAURANT_KEY, updated);
              toast.success('Saved.');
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
