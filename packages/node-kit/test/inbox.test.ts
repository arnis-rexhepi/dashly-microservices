import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';
import { InboxCleanup } from '../src/index.js';

const logger = pino({ level: 'silent' });

describe('InboxCleanup', () => {
  it('deletes inbox rows older than the retention period', async () => {
    const query = vi.fn(() => Promise.resolve({ rowCount: 3 }));
    const cleanup = new InboxCleanup({ pool: { query } as never, logger, retentionDays: 7 });

    await expect(cleanup.runOnce()).resolves.toBe(3);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM processed_messages'),
      [7],
    );
  });

  it('keeps going when the database is away', async () => {
    const query = vi.fn(() => Promise.reject(new Error('connection refused')));
    const cleanup = new InboxCleanup({ pool: { query } as never, logger });
    await expect(cleanup.runOnce()).resolves.toBe(0);
  });

  it('runs on its timer until stopped', async () => {
    vi.useFakeTimers();
    try {
      const query = vi.fn(() => Promise.resolve({ rowCount: 0 }));
      const cleanup = new InboxCleanup({ pool: { query } as never, logger, intervalMs: 1_000 });
      cleanup.start();
      await vi.advanceTimersByTimeAsync(2_500);
      expect(query).toHaveBeenCalledTimes(2);
      await cleanup.stop();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(query).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
