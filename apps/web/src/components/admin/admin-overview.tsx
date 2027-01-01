'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pause, Play } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { FleetMap } from '@/components/map';
import { LiveIndicator } from '@/components/order/live-indicator';
import { useLiveTopic } from '@/components/providers/live-provider';
import { ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { isProblemEvent, summarizeEvent } from '@/lib/admin/events';
import { adminApi } from '@/lib/api/endpoints';
import type {
  CancellationReason,
  AdminCourier,
  AdminMetrics,
  HealthStatus,
  LiveEvent,
  LocationUpdatedData,
  SystemHealth,
} from '@/lib/api/types';
import { formatClock } from '@/lib/format/time';
import { cn } from '@/lib/utils';
import { Page, PageHeader } from '@/components/layout/page';
import { Stat } from '@/components/ui/stat';
import { DataTable, Td } from '@/components/ui/table';
import { CANCELLATION_LABEL } from '@/lib/orders/status';

const FEED_LIMIT = 60;

const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const fmt = (value: number | null | undefined, suffix = '') =>
  value === null || value === undefined ? '—' : `${number.format(value)}${suffix}`;

/** The operations overview: health, key numbers, live events and the courier fleet. */
export function AdminOverview() {
  return (
    <Page width="full" className="space-y-6">
      <PageHeader title="Overview" badge={<LiveIndicator pollSeconds={15} />} />
      <MetricsStrip />
      <SystemHealthGrid />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <EventFeed />
        <FleetPanel />
      </div>
      <ServiceMetricsTable />
    </Page>
  );
}

function useMetrics() {
  return useQuery({
    queryKey: ['admin', 'metrics'],
    queryFn: adminApi.metrics,
    refetchInterval: 15_000,
  });
}

function MetricsStrip() {
  const metrics = useMetrics();
  if (metrics.isError) {
    return (
      <ErrorState
        compact
        title="Metrics are unavailable"
        error={metrics.error}
        onRetry={() => void metrics.refetch()}
        retrying={metrics.isFetching}
      />
    );
  }
  const data = metrics.data;
  // Only reasons that actually happened; a list of zeros is noise.
  const reasons = Object.entries(data?.compensationsLastHour?.byReason ?? {}).filter(
    ([, count]) => count > 0,
  );
  const tiles: { label: string; value: string; note?: string; tone?: 'danger'; href?: string }[] =
    data
      ? [
          { label: 'Orders, last hour', value: fmt(data.ordersLastHour) },
          {
            label: 'Compensations, last hour',
            value: fmt(data.compensationsLastHour?.total),
            note: reasons.length
              ? reasons
                  .map(
                    ([reason, count]) =>
                      `${CANCELLATION_LABEL[reason as CancellationReason] ?? reason.replaceAll('_', ' ')} ${count}`,
                  )
                  .join(' · ')
              : 'Refunds the saga issued',
          },
          {
            label: 'Dead-lettered messages',
            value: fmt(data.dlqDepth),
            tone: data.dlqDepth ? 'danger' : undefined,
            href: '/admin/messaging',
            note: data.dlqDepth ? 'Review and replay' : 'All queues clean',
          },
          {
            label: 'Outbox backlog',
            value: fmt(data.outboxBacklog),
            note: 'Events waiting to publish',
          },
        ]
      : [];

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.isPending
        ? [0, 1, 2, 3].map((tile) => <Skeleton key={tile} className="h-28 rounded-card" />)
        : tiles.map((tile) => {
            const stat = (
              <Stat
                boxed
                label={tile.label}
                value={tile.value}
                note={tile.note}
                tone={tile.tone}
                className={tile.href ? 'transition-colors hover:border-ink/30' : undefined}
              />
            );
            return tile.href ? (
              <Link key={tile.label} href={tile.href} className="block rounded-card">
                {stat}
              </Link>
            ) : (
              <Fragment key={tile.label}>{stat}</Fragment>
            );
          })}
    </div>
  );
}

const INFRASTRUCTURE_LABEL: Record<string, string> = {
  postgres: 'PostgreSQL',
  rabbitmq: 'RabbitMQ',
  redis: 'Redis',
};

const STATUS_STYLE: Record<HealthStatus | 'unknown', { dot: string; label: string }> = {
  up: { dot: 'bg-success', label: 'Up' },
  degraded: { dot: 'bg-warning', label: 'Degraded' },
  down: { dot: 'bg-danger', label: 'Down' },
  unknown: { dot: 'bg-ink-faint', label: 'Unknown' },
};

function SystemHealthGrid() {
  const system = useQuery({
    queryKey: ['admin', 'system'],
    queryFn: adminApi.system,
    refetchInterval: 15_000,
  });

  return (
    <Panel
      title="System health"
      action={
        system.data ? (
          <span className="text-xs text-ink-muted tabular-nums">
            checked {formatClock(system.data.checkedAt)}
          </span>
        ) : null
      }
    >
      {system.isPending ? (
        <LoadingRegion
          label="Checking services"
          className="-mr-px -mb-px grid sm:grid-cols-3 lg:grid-cols-5"
        >
          {Array.from({ length: 10 }, (_, index) => (
            <div key={index} className={HEALTH_TILE}>
              <Skeleton className="h-4 w-24" />
              <Skeleton className="mt-2 h-3 w-16" />
            </div>
          ))}
        </LoadingRegion>
      ) : system.isError ? (
        <ErrorState
          compact
          className="m-4"
          title="Health check failed"
          error={system.error}
          onRetry={() => void system.refetch()}
          retrying={system.isFetching}
        />
      ) : (
        <HealthTiles system={system.data} />
      )}
    </Panel>
  );
}

const HEALTH_TILE = 'border-r border-b border-hairline px-4 py-3';

function HealthTiles({ system }: { system: SystemHealth }) {
  const infrastructure = Object.entries(system.infrastructure);
  return (
    // Each tile draws its right and bottom border; the grid is pulled out by 1px so the
    // panel clips the outermost ones. A short last row then shows white, not grey.
    <div className="-mr-px -mb-px grid sm:grid-cols-3 lg:grid-cols-5">
      {system.services.map((service) => {
        const style = STATUS_STYLE[service.status] ?? STATUS_STYLE.unknown;
        return (
          <div key={service.name} className={HEALTH_TILE}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-caption font-semibold">{service.name}</p>
              <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                <span className={cn('size-2 rounded-full', style.dot)} aria-hidden="true" />
                {style.label}
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted tabular-nums">
              {service.latencyMs !== null ? `${Math.round(service.latencyMs)} ms` : 'no answer'}
              {service.version ? ` · ${service.version}` : ''}
            </p>
          </div>
        );
      })}
      {infrastructure.map(([name, health]) => {
        const style = STATUS_STYLE[health?.status ?? 'unknown'] ?? STATUS_STYLE.unknown;
        return (
          <div key={name} className={HEALTH_TILE}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-caption font-semibold">
                {INFRASTRUCTURE_LABEL[name] ?? name}
              </p>
              <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                <span className={cn('size-2 rounded-full', style.dot)} aria-hidden="true" />
                {style.label}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-ink-muted">
              {health?.reportedBy.length ? `via ${health.reportedBy.join(', ')}` : 'infrastructure'}
            </p>
          </div>
        );
      })}
    </div>
  );
}

function EventFeed() {
  const queryClient = useQueryClient();
  const [events, setEvents] = useState<LiveEvent[]>([]);
  const [paused, setPaused] = useState(false);

  useLiveTopic('admin', (event) => {
    if (event.type === 'delivery.location_updated') {
      // Too frequent for the feed; use it to move couriers on the fleet map instead.
      const data = event.data as unknown as LocationUpdatedData;
      queryClient.setQueryData<AdminCourier[]>(['admin', 'couriers'], (couriers) =>
        couriers?.map((courier) =>
          courier.id === data.courierId
            ? {
                ...courier,
                location: { ...data.location, heading: data.heading },
                lastSeenAt: data.recordedAt,
              }
            : courier,
        ),
      );
      return;
    }
    if (paused) return;
    setEvents((current) =>
      current.some((existing) => existing.id === event.id)
        ? current
        : [event, ...current].slice(0, FEED_LIMIT),
    );
    if (event.type.startsWith('order.') || event.type.startsWith('payment.')) {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
    }
  });

  return (
    <Panel
      title="Live events"
      action={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setPaused((value) => !value)}
          aria-pressed={paused}
        >
          {paused ? <Play /> : <Pause />}
          {paused ? 'Resume' : 'Pause'}
        </Button>
      }
    >
      {events.length === 0 ? (
        <div className="grid h-110 place-items-center px-6 text-center">
          <div>
            <p className="text-lg font-semibold">Waiting for the next event</p>
            <p className="mt-1.5 text-sm text-ink-muted">
              Place an order in another tab to watch the saga run.
            </p>
          </div>
        </div>
      ) : (
        // A fixed height matches the map beside it. Scroll anchoring is off so new
        // events arriving at the top keep the newest in view instead of leaving a
        // half-cut row under the header.
        <ol
          className="h-110 divide-y divide-hairline overflow-y-auto [overflow-anchor:none]"
          aria-live="polite"
          aria-relevant="additions"
        >
          {events.map((event) => (
            <li
              key={event.id}
              className="grid grid-cols-[64px_minmax(0,1fr)] gap-3 px-4 py-2.5 text-caption"
            >
              <time dateTime={event.occurredAt} className="text-xs text-ink-muted tabular-nums">
                {formatClock(event.occurredAt)}
              </time>
              <div className="min-w-0">
                <p
                  className={cn(
                    'font-mono text-xs',
                    isProblemEvent(event.type) ? 'text-danger' : 'text-ink-muted',
                  )}
                >
                  {event.type}
                </p>
                <p className="truncate">{summarizeEvent(event)}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function FleetPanel() {
  const couriers = useQuery({
    queryKey: ['admin', 'couriers'],
    queryFn: adminApi.couriers,
    refetchInterval: 30_000,
  });
  const counts = (couriers.data ?? []).reduce(
    (sum, courier) => ({ ...sum, [courier.status]: (sum[courier.status] ?? 0) + 1 }),
    {} as Record<string, number>,
  );

  return (
    <Panel
      title="Couriers"
      action={
        couriers.data ? (
          <p className="text-xs text-ink-muted tabular-nums">
            {counts.busy ?? 0} delivering · {counts.available ?? 0} free · {counts.offline ?? 0}{' '}
            offline
          </p>
        ) : null
      }
    >
      <div className="h-110">
        {couriers.isError ? (
          <ErrorState
            compact
            className="m-4"
            title="Couriers did not load"
            error={couriers.error}
            onRetry={() => void couriers.refetch()}
            retrying={couriers.isFetching}
          />
        ) : (
          <FleetMap couriers={couriers.data ?? []} />
        )}
      </div>
    </Panel>
  );
}

function ServiceMetricsTable() {
  const metrics = useMetrics();
  const services: AdminMetrics['services'] = metrics.data?.services ?? [];
  // The metrics strip above already explains a failed or empty metrics request.
  if (metrics.isError || (metrics.data && services.length === 0)) return null;
  if (metrics.isPending) {
    return (
      <LoadingRegion label="Loading service metrics">
        <Skeleton className="h-56 rounded-card" />
      </LoadingRegion>
    );
  }

  return (
    <Panel title="Services">
      <DataTable
        framed={false}
        caption="Service metrics"
        columns={[
          { label: 'Service' },
          { label: 'Requests / s', align: 'right' },
          { label: 'p95 latency', align: 'right' },
          { label: 'Error rate', align: 'right' },
          { label: 'Outbox pending', align: 'right' },
        ]}
      >
        {services.map((service) => (
          <tr key={service.name}>
            <Td className="font-mono text-caption font-semibold">{service.name}</Td>
            <Td align="right">{fmt(service.requestsPerSecond)}</Td>
            <Td align="right">{fmt(service.p95LatencyMs, ' ms')}</Td>
            <Td align="right" className={cn((service.errorRate ?? 0) > 0.01 && 'text-danger')}>
              {service.errorRate === null ? '—' : `${number.format(service.errorRate * 100)} %`}
            </Td>
            <Td align="right">{fmt(service.outboxPending)}</Td>
          </tr>
        ))}
      </DataTable>
      <p className="border-t border-hairline px-4 py-2 text-xs text-ink-muted">
        From Prometheus · {metrics.data ? formatClock(metrics.data.generatedAt) : ''}
      </p>
    </Panel>
  );
}
