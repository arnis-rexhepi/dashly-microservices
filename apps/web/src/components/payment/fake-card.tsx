'use client';

import { LogoMark } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';

/**
 * The built-in test provider. It looks like a card so the flow feels real, but it
 * is clearly labelled as a test and offers a declined card to demo the failure path.
 */
export function FakeCardPanel({
  amountLabel,
  holder,
  onPay,
  onDecline,
  paying,
  declining,
}: {
  amountLabel: string;
  holder: string;
  onPay: () => void;
  onDecline: () => void;
  paying: boolean;
  declining: boolean;
}) {
  return (
    <div className="space-y-5">
      <div
        className="relative aspect-[1.586] w-full max-w-sm overflow-hidden rounded-sheet bg-ink p-6 text-white shadow-float"
        aria-label="Test card"
        role="img"
      >
        {/* Two soft brand circles give the card some depth without a pattern. */}
        <span
          aria-hidden="true"
          className="absolute -right-14 -bottom-24 size-60 rounded-full bg-brand"
        />
        <span
          aria-hidden="true"
          className="absolute right-28 -bottom-16 size-36 rounded-full bg-white/7"
        />
        <div className="relative flex h-full flex-col justify-between">
          <div className="flex items-start justify-between">
            <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold">
              Test mode
            </span>
            <LogoMark className="size-8" />
          </div>
          <div>
            <p className="font-mono text-lg tracking-widest tabular-nums sm:text-xl">
              4242 4242 4242 4242
            </p>
            <div className="mt-3 flex justify-between text-xs font-semibold text-white/70">
              <span className="truncate">{holder}</span>
              <span className="tabular-nums">12 / 34</span>
            </div>
          </div>
        </div>
      </div>

      <p className="max-w-sm text-sm text-ink-muted">
        This preview uses a simulated card provider. Nothing is charged; the order goes through
        exactly as a real one would.
      </p>

      <div className="flex max-w-sm flex-col gap-2">
        <Button size="lg" onClick={onPay} loading={paying} disabled={declining}>
          Pay {amountLabel}
        </Button>
        <Button variant="secondary" onClick={onDecline} loading={declining} disabled={paying}>
          Simulate a declined card
        </Button>
      </div>
    </div>
  );
}
