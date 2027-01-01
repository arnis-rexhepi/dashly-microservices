'use client';

import { ExternalLink, Wrench } from 'lucide-react';
import { RequireRole } from '@/components/auth/require-role';
import { Button } from '@/components/ui/button';
import { StaffHeader, StaffHeaderSkeleton } from '@/components/layout/staff-header';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';
import { useRuntimeConfig } from '@/lib/config/runtime-context';

const NAV = [
  { href: '/admin', label: 'Overview', exact: true },
  { href: '/admin/orders', label: 'Orders' },
  { href: '/admin/messaging', label: 'Messaging' },
];

/** Frame of the operations console. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole
      role="admin"
      fallback={
        <LoadingRegion>
          <StaffHeaderSkeleton />
          <div className="mx-auto grid max-w-app gap-4 p-6 md:grid-cols-4">
            {[0, 1, 2, 3].map((tile) => (
              <Skeleton key={tile} className="h-24 rounded-card" />
            ))}
          </div>
        </LoadingRegion>
      }
    >
      <StaffHeader area="Ops" homeHref="/admin" nav={NAV}>
        <ToolsMenu />
      </StaffHeader>
      <main id="main">{children}</main>
    </RequireRole>
  );
}

/** Links to the observability tools that run next to Dashly. */
function ToolsMenu() {
  const { tools } = useRuntimeConfig();
  const links = [
    { label: 'Grafana dashboards', href: tools.grafana },
    { label: 'Jaeger traces', href: tools.jaeger },
    { label: 'RabbitMQ console', href: tools.rabbitmq },
    { label: 'API docs', href: tools.apiDocs },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Tools"
          className="px-3 text-white/70 hover:bg-white/10 hover:text-white"
        >
          <Wrench aria-hidden="true" />
          <span className="hidden sm:inline">Tools</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {links.map((link) => (
          <DropdownMenuItem key={link.label} asChild>
            <a href={link.href} target="_blank" rel="noreferrer">
              <ExternalLink />
              {link.label}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
