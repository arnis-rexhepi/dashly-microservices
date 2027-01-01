'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { OrderStatusChip } from '@/components/order/order-status-chip';
import { EmptyState, ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { FilterChip } from '@/components/ui/chip';
import { adminApi } from '@/lib/api/endpoints';
import type { OrderStatus } from '@/lib/api/types';
import { formatMoney } from '@/lib/format/money';
import { formatDateTime } from '@/lib/format/time';
import { ORDER_STATUS } from '@/lib/orders/status';
import { shortId } from '@/lib/utils';
import { Page, PageHeader } from '@/components/layout/page';
import { Pagination } from '@/components/ui/pagination';
import { CANCELLATION_LABEL, REFUND_LABEL } from '@/lib/orders/status';
import { DataTable, Td } from '@/components/ui/table';
import { Stat } from '@/components/ui/stat';

const STATUSES = Object.keys(ORDER_STATUS) as OrderStatus[];

/** Every order on the platform, filterable by status. */
export function AdminOrders() {
  const [status, setStatus] = useState<OrderStatus | null>(null);
  const [page, setPage] = useState(1);

  const stats = useQuery({
    queryKey: ['admin', 'orders', 'stats'],
    queryFn: adminApi.orderStats,
    refetchInterval: 30_000,
  });
  const orders = useQuery({
    queryKey: ['admin', 'orders', { status, page }],
    queryFn: () => adminApi.orders({ status: status ?? undefined, page }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  const totalPages = orders.data
    ? Math.max(1, Math.ceil(orders.data.total / (orders.data.pageSize || 20)))
    : 1;
  const today = stats.data?.today;

  return (
    <Page width="full" className="space-y-6">
      <PageHeader title="Orders" />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Orders today', value: today?.orders },
          {
            label: 'Revenue today',
            value: today ? formatMoney(today.revenue, stats.data?.currency) : undefined,
          },
          { label: 'Cancelled today', value: today?.cancelled },
          { label: 'Refunded today', value: today?.refunded },
        ].map((tile) => (
          <Stat
            key={tile.label}
            boxed
            label={tile.label}
            value={tile.value ?? '—'}
            loading={stats.isPending}
          />
        ))}
      </div>

      <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-2">
        {[null, ...STATUSES].map((value) => {
          const active = status === value;
          const count = value ? stats.data?.byStatus[value] : undefined;
          return (
            <FilterChip
              key={value ?? 'all'}
              pressed={active}
              onClick={() => {
                setStatus(value);
                setPage(1);
              }}
            >
              {value ? ORDER_STATUS[value].label : 'All'}
              {count !== undefined ? (
                <span className="text-xs font-semibold tabular-nums opacity-70">{count}</span>
              ) : null}
            </FilterChip>
          );
        })}
      </div>

      {orders.isPending ? (
        <LoadingRegion label="Loading orders" className="space-y-2">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full" />
          ))}
        </LoadingRegion>
      ) : orders.isError ? (
        <ErrorState
          title="Orders did not load"
          error={orders.error}
          onRetry={() => void orders.refetch()}
          retrying={orders.isFetching}
        />
      ) : orders.data.items.length === 0 ? (
        <EmptyState
          title={
            status ? `No orders are ${ORDER_STATUS[status].label.toLowerCase()}` : 'No orders yet'
          }
          description="Orders appear here the moment a customer places them."
          action={
            status ? (
              <Button variant="secondary" onClick={() => setStatus(null)}>
                Show all orders
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="space-y-3">
          <DataTable
            minWidth="min-w-205"
            dimmed={orders.isPlaceholderData}
            caption="Orders"
            columns={[
              { label: 'Order' },
              { label: 'Restaurant' },
              { label: 'Status' },
              { label: 'Refund' },
              { label: 'Placed' },
              { label: 'Total', align: 'right' },
            ]}
          >
            {orders.data.items.map((order) => (
              <tr key={order.id}>
                <Td className="text-caption font-semibold">#{shortId(order.id)}</Td>
                <Td>{order.restaurantName}</Td>
                <Td>
                  <OrderStatusChip status={order.status} />
                  {order.cancellationReason ? (
                    <span className="ml-2 text-xs text-ink-muted">
                      {CANCELLATION_LABEL[order.cancellationReason]}
                    </span>
                  ) : null}
                </Td>
                <Td className="text-ink-muted">{REFUND_LABEL[order.refundStatus]}</Td>
                <Td className="whitespace-nowrap text-ink-muted">
                  {formatDateTime(order.createdAt)}
                </Td>
                <Td align="right">{formatMoney(order.total, order.currency)}</Td>
              </tr>
            ))}
          </DataTable>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted tabular-nums">{orders.data.total} orders</p>
            <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
          </div>
        </div>
      )}
    </Page>
  );
}
