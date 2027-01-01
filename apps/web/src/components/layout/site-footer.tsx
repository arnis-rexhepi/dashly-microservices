import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';

const COLUMNS = [
  {
    title: 'Order',
    links: [
      { href: '/#restaurants', label: 'All restaurants' },
      { href: '/orders', label: 'Your orders' },
    ],
  },
  {
    title: 'Work with us',
    links: [
      { href: '/signup?as=restaurant', label: 'Add your restaurant' },
      { href: '/signup?as=courier', label: 'Deliver with Dashly' },
    ],
  },
];

/** Footer of the customer-facing site: two invitations, the links and the address. */
export function SiteFooter() {
  return (
    <footer className="mt-24 bg-ink text-white/70">
      <div className="mx-auto max-w-7xl px-4 pt-14 pb-8 sm:px-6">
        <div className="grid gap-4 border-b border-white/10 pb-12 sm:grid-cols-2">
          <Invite
            href="/signup?as=restaurant"
            title="Run a kitchen in Prishtina?"
            body="Reach new customers and manage orders from one live board."
          />
          <Invite
            href="/signup?as=courier"
            title="Ride with Dashly"
            body="Pick your hours, see every offer before you accept it."
          />
        </div>

        <div className="grid gap-10 py-12 sm:grid-cols-[1.6fr_1fr_1fr]">
          <div className="space-y-4">
            <Logo tone="light" />
            <p className="max-w-xs text-sm leading-relaxed">
              Food from Prishtina kitchens, brought by couriers who know the city.
            </p>
          </div>
          {COLUMNS.map((column) => (
            <div key={column.title}>
              <p className="text-sm font-semibold text-white">{column.title}</p>
              <ul className="mt-3 space-y-2 text-sm">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="transition-colors hover:text-white">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 border-t border-white/10 pt-6 text-caption text-white/50 sm:flex-row sm:justify-between">
          <p>© {new Date().getFullYear()} Dashly · Bulevardi Nëna Terezë 1, 10000 Prishtinë</p>
          <p>Payments run in test mode during the preview.</p>
        </div>
      </div>
    </footer>
  );
}

function Invite({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <Link
      href={href}
      className="group flex items-start justify-between gap-6 rounded-card bg-white/6 p-6 transition-colors hover:bg-white/10"
    >
      <span>
        <span className="block text-lg font-semibold text-white">{title}</span>
        <span className="mt-1 block text-sm">{body}</span>
      </span>
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-strong text-white transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
        <ArrowUpRight className="size-5 stroke-[2]" aria-hidden="true" />
      </span>
    </Link>
  );
}
