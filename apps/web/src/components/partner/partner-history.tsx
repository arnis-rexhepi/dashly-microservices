'use client';

import { useQuery } from '@tanstack/react-query';
import { EmptyState, ErrorState } from '@/components/states/states';
import { StatusChip } from '@/components/ui/chip';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { partnerApi } from '@/lib/api/endpoints';
import { formatMoney } from '@/lib/format/money';
import { formatDateTime } from '@/lib/format/time';
import { RESTAURANT_ORDER_STATUS } from '@/lib/orders/status';
import { shortId } from '@/lib/utils';
import { Page, PageHeader } from '@/components/layout/page';
import { Stat } from '@/components/ui/stat';
import { DataTable, Td } from '@/components/ui/table';

/** Finished, cancelled and rejected orders. */
export function PartnerHistory() {
  const orders = useQuery({
    queryKey: ['partner', 'orders', 'history'],
    queryFn: () => partnerApi.orders('history'),
  });

  const delivered = orders.data?.filter((order) => order.status === 'delivered') ?? [];
  const revenue = delivered.reduce((sum, order) => sum + order.total, 0);

  return (
    <Page>
      <PageHeader
        title="Order history"
        description="Delivered, cancelled and rejected orders."
        actions={
          orders.data && orders.data.length > 0 ? (
            <div className="flex gap-8">
              <Stat label="Delivered" value={delivered.length} />
              <Stat label="Revenue" value={formatMoney(revenue, orders.data[0]?.currency)} />
            </div>
          ) : null
        }
      />

      <div className="mt-8">
        {orders.isPending ? (
          <LoadingRegion label="Loading history" className="space-y-2">
            {[0, 1, 2, 3, 4].map((row) => (
              <Skeleton key={row} className="h-12 w-full" />
            ))}
          </LoadingRegion>
        ) : orders.isError ? (
          <ErrorState
            title="History did not load"
            error={orders.error}
            onRetry={() => void orders.refetch()}
            retrying={orders.isFetching}
          />
        ) : orders.data.length === 0 ? (
          <EmptyState
            title="No finished orders yet"
            description="Delivered, cancelled and rejected orders are listed here for your records."
          />
        ) : (
          <DataTable
            caption="Finished orders"
            columns={[
              { label: 'Order' },
              { label: 'Customer' },
              { label: 'Items' },
              { label: 'Placed' },
              { label: 'Status' },
              { label: 'Total', align: 'right' },
            ]}
          >
            {orders.data.map((order) => {
              const status = RESTAURANT_ORDER_STATUS[order.status];
              return (
                <tr key={order.orderId}>
                  <Td className="text-caption font-semibold">#{shortId(order.orderId)}</Td>
                  <Td>{order.customerName}</Td>
                  <Td className="text-ink-muted">
                    {order.items.map((item) => `${item.quantity}× ${item.name}`).join(', ')}
                  </Td>
                  <Td className="whitespace-nowrap text-ink-muted">
                    {formatDateTime(order.placedAt)}
                  </Td>
                  <Td>
                    <StatusChip tone={status?.tone ?? 'neutral'}>
                      {status?.label ?? order.status}
                    </StatusChip>
                  </Td>
                  <Td align="right">{formatMoney(order.total, order.currency)}</Td>
                </tr>
              );
            })}
          </DataTable>
        )}
      </div>
    </Page>
  );
}
