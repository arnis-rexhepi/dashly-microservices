'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/states/states';
import { Button } from '@/components/ui/button';
import { StatusChip } from '@/components/ui/chip';
import { ConfirmDialog } from '@/components/ui/dialog';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { adminApi } from '@/lib/api/endpoints';
import type { QueueInfo, QueueKind } from '@/lib/api/types';

import { cn } from '@/lib/utils';
import { Page, PageHeader } from '@/components/layout/page';
import { errorMessage } from '@/lib/api/errors';
import { DataTable, Td } from '@/components/ui/table';
import { Alert } from '@/components/ui/alert';

const KIND_TONE: Record<QueueKind, 'neutral' | 'progress' | 'attention' | 'danger'> = {
  main: 'progress',
  retry: 'attention',
  dlq: 'danger',
  live: 'neutral',
};

const QUEUE_KIND_LABEL: Record<QueueKind, string> = {
  main: 'Main',
  retry: 'Retry',
  dlq: 'Dead letter',
  live: 'Live',
};

const rate = (value: number | null) => (value === null ? '—' : value.toFixed(1));

/** Dead-lettered messages first, then the queues that hold anything. */
function sortQueues(queues: QueueInfo[]): QueueInfo[] {
  const weight = (queue: QueueInfo) =>
    (queue.kind === 'dlq' && queue.messagesReady > 0 ? 0 : 2) + (queue.messagesReady > 0 ? 0 : 1);
  return [...queues].sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name));
}

/** RabbitMQ queues, retry queues and dead-letter queues, with replay for DLQs. */
export function AdminMessaging() {
  const queryClient = useQueryClient();
  const [showRetry, setShowRetry] = useState(false);
  const [replaying, setReplaying] = useState<QueueInfo | null>(null);

  const queues = useQuery({
    queryKey: ['admin', 'queues'],
    queryFn: adminApi.queues,
    refetchInterval: 10_000,
  });

  const replay = useMutation({
    mutationFn: (queue: QueueInfo) => adminApi.replay(queue.name),
    onSuccess: (result, queue) => {
      setReplaying(null);
      toast.success(
        `Moved ${result.moved} ${result.moved === 1 ? 'message' : 'messages'} out of ${queue.name}`,
      );
    },
    onError: (error) => {
      setReplaying(null);
      toast.error(errorMessage(error));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['admin', 'queues'] }),
  });

  const visible = queues.data
    ? sortQueues(queues.data.filter((queue) => showRetry || queue.kind !== 'retry'))
    : [];
  const deadLettered =
    queues.data?.filter((queue) => queue.kind === 'dlq' && queue.messagesReady > 0) ?? [];

  return (
    <Page width="full" className="space-y-6">
      <PageHeader
        title="Messaging"
        description="A message that fails three retries lands in its queue’s dead-letter queue. Fix the cause, then replay it back into the main queue."
        actions={
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <Switch checked={showRetry} onCheckedChange={setShowRetry} />
            Show retry queues
          </label>
        }
      />

      {deadLettered.length > 0 ? (
        <Alert>
          {deadLettered.length === 1
            ? 'One dead-letter queue holds'
            : `${deadLettered.length} dead-letter queues hold`}{' '}
          {deadLettered.reduce((sum, queue) => sum + queue.messagesReady, 0)} failed messages.
        </Alert>
      ) : null}

      {queues.isPending ? (
        <LoadingRegion label="Loading queues" className="space-y-2">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full" />
          ))}
        </LoadingRegion>
      ) : queues.isError ? (
        <ErrorState
          title="Queues did not load"
          error={queues.error}
          onRetry={() => void queues.refetch()}
          retrying={queues.isFetching}
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="No queues yet"
          description="Queues appear once the services connect to RabbitMQ."
        />
      ) : (
        <DataTable
          minWidth="min-w-215"
          caption="Message queues"
          columns={[
            { label: 'Queue' },
            { label: 'Kind' },
            { label: 'Ready', align: 'right' },
            { label: 'Unacked', align: 'right' },
            { label: 'Consumers', align: 'right' },
            { label: 'In / s', align: 'right' },
            { label: 'Out / s', align: 'right' },
            { label: 'Actions', align: 'right', hideLabel: true },
          ]}
        >
          {visible.map((queue) => {
            const failing = queue.kind === 'dlq' && queue.messagesReady > 0;
            return (
              <tr key={queue.name} className={cn(failing && 'bg-danger-soft/60')}>
                <Td className="font-mono text-caption font-semibold">{queue.name}</Td>
                <Td>
                  <StatusChip tone={KIND_TONE[queue.kind]}>
                    {QUEUE_KIND_LABEL[queue.kind]}
                  </StatusChip>
                </Td>
                <Td align="right" className={cn(failing && 'font-semibold text-danger')}>
                  {queue.messagesReady}
                </Td>
                <Td align="right">{queue.messagesUnacked}</Td>
                <Td
                  align="right"
                  className={cn(queue.kind === 'main' && queue.consumers === 0 && 'text-danger')}
                >
                  {queue.consumers}
                </Td>
                <Td align="right">{rate(queue.publishRate)}</Td>
                <Td align="right">{rate(queue.deliverRate)}</Td>
                <Td align="right" className="py-2">
                  {queue.kind === 'dlq' ? (
                    <Button
                      size="sm"
                      variant={failing ? 'primary' : 'ghost'}
                      disabled={!failing}
                      onClick={() => setReplaying(queue)}
                    >
                      <RotateCcw /> Replay
                    </Button>
                  ) : null}
                </Td>
              </tr>
            );
          })}
        </DataTable>
      )}

      <ConfirmDialog
        open={replaying !== null}
        onOpenChange={(open) => (open ? undefined : setReplaying(null))}
        title={`Replay ${replaying?.messagesReady ?? 0} messages?`}
        description={`They move from ${replaying?.name} back into ${replaying?.name.replace(/\.dlq$/, '')} and are handled again. Handlers are idempotent, so messages that already succeeded are skipped.`}
        confirmLabel="Replay messages"
        cancelLabel="Cancel"
        loading={replay.isPending}
        onConfirm={() => replaying && replay.mutate(replaying)}
      />
    </Page>
  );
}
