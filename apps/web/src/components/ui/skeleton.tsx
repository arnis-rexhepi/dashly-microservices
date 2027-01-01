import { cn } from '@/lib/utils';

/** A shimmering placeholder block. Give it the size of the content it stands in for. */
export function Skeleton({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return <div aria-hidden="true" className={cn('skeleton', className)} style={style} />;
}

/** Wraps skeletons so screen readers hear one "Loading" instead of nothing. */
export function LoadingRegion({
  label = 'Loading',
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
