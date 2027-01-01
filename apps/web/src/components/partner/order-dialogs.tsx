'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { RadioCards } from '@/components/ui/radio-cards';
import { SegmentedControl } from '@/components/ui/segmented-control';
import type { RestaurantOrder } from '@/lib/api/types';
import { shortId } from '@/lib/utils';

const PREP_TIMES = ['10', '15', '20', '30', '45'] as const;

/** The prep-time option closest to the restaurant's usual time. */
function nearestPrepTime(minutes: number): (typeof PREP_TIMES)[number] {
  return PREP_TIMES.reduce((best, option) =>
    Math.abs(Number(option) - minutes) < Math.abs(Number(best) - minutes) ? option : best,
  );
}

/** Accept an order and promise a prep time. */
export function AcceptDialog({
  order,
  defaultMinutes,
  pending,
  onClose,
  onAccept,
}: {
  order: RestaurantOrder | null;
  defaultMinutes: number;
  pending: boolean;
  onClose: () => void;
  onAccept: (minutes: number) => void;
}) {
  return (
    <Dialog open={order !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {order ? (
        // A new key per order starts each dialog fresh instead of keeping the last choice.
        <AcceptDialogContent
          key={order.orderId}
          order={order}
          defaultMinutes={defaultMinutes}
          pending={pending}
          onClose={onClose}
          onAccept={onAccept}
        />
      ) : null}
    </Dialog>
  );
}

function AcceptDialogContent({
  order,
  defaultMinutes,
  pending,
  onClose,
  onAccept,
}: {
  order: RestaurantOrder;
  defaultMinutes: number;
  pending: boolean;
  onClose: () => void;
  onAccept: (minutes: number) => void;
}) {
  const [minutes, setMinutes] = useState(nearestPrepTime(defaultMinutes));
  return (
    <DialogContent
      title={`Accept order ${shortId(order.orderId)}`}
      description="How long until it is packed and ready for the courier?"
    >
      <DialogBody>
        <SegmentedControl
          label="Prep time in minutes"
          size="lg"
          className="flex w-full"
          value={minutes}
          onValueChange={setMinutes}
          options={PREP_TIMES.map((value) => ({ value, label: `${value} min` }))}
        />
        <p className="mt-3 text-caption text-ink-muted">
          We start looking for a courier now and time their arrival to this.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Back
        </Button>
        <Button loading={pending} onClick={() => onAccept(Number(minutes))}>
          Accept · ready in {minutes} min
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

const REJECT_REASONS = [
  'Too busy to make it in time',
  'An item is sold out',
  'Kitchen is closing',
  'Other',
] as const;
type RejectReason = (typeof REJECT_REASONS)[number];

const MIN_DETAILS = 3;

/** Reject an order with a reason the customer will see. */
export function RejectDialog({
  order,
  pending,
  onClose,
  onReject,
}: {
  order: RestaurantOrder | null;
  pending: boolean;
  onClose: () => void;
  onReject: (reason: string) => void;
}) {
  return (
    <Dialog open={order !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {order ? (
        <RejectDialogContent
          key={order.orderId}
          order={order}
          pending={pending}
          onClose={onClose}
          onReject={onReject}
        />
      ) : null}
    </Dialog>
  );
}

function RejectDialogContent({
  order,
  pending,
  onClose,
  onReject,
}: {
  order: RestaurantOrder;
  pending: boolean;
  onClose: () => void;
  onReject: (reason: string) => void;
}) {
  const [choice, setChoice] = useState<RejectReason>(REJECT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [tried, setTried] = useState(false);
  const needsDetails = choice === 'Other';
  const missingDetails = needsDetails && details.trim().length < MIN_DETAILS;
  const reason = [needsDetails ? '' : choice, details.trim()].filter(Boolean).join(': ');

  return (
    <DialogContent
      title={`Reject order ${shortId(order.orderId)}`}
      description={`${order.customerName} gets a full refund automatically.`}
    >
      <DialogBody className="space-y-5">
        <RadioCards
          label="Reason"
          value={choice}
          onValueChange={setChoice}
          options={REJECT_REASONS.map((value) => ({ value, title: value }))}
        />
        <Field
          label={needsDetails ? 'What happened?' : 'Anything to add?'}
          htmlFor="reject-details"
          optional={!needsDetails}
          error={tried && missingDetails ? 'Tell the customer in a few words.' : undefined}
          hint="The customer sees this with their refund."
        >
          <Textarea
            id="reject-details"
            rows={2}
            maxLength={200}
            value={details}
            onChange={(event) => setDetails(event.target.value)}
            placeholder="We ran out of pitalka tonight"
            aria-invalid={tried && missingDetails ? true : undefined}
            aria-describedby={
              tried && missingDetails ? 'reject-details-error' : 'reject-details-hint'
            }
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Back
        </Button>
        <Button
          variant="danger"
          loading={pending}
          onClick={() => {
            setTried(true);
            if (!missingDetails) onReject(reason);
          }}
        >
          Reject and refund
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
