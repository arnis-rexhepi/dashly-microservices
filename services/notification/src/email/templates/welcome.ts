import type { UserRole } from '@dashly/contracts';
import { firstName } from '../format.js';
import { button, heading, paragraph, renderLayout, renderText } from '../layout.js';
import { homeLink } from '../links.js';
import type { RenderedEmail, TemplateContext } from '../types.js';

export interface WelcomeData {
  name: string;
  role: UserRole;
}

interface RoleCopy {
  intro: string;
  next: string;
  action: string;
}

// Each kind of account has a different first step, so the welcome says what it is.
const COPY: Record<UserRole, RoleCopy> = {
  customer: {
    intro:
      'Your account is ready. Order from the best kitchens in Prishtina and follow your courier on the map, right up to your door.',
    next: 'Pick a restaurant, choose your dishes and we will take it from there.',
    action: 'Find something to eat',
  },
  restaurant: {
    intro:
      'Your partner account is ready. A few minutes from now your kitchen can be taking orders from customers across Prishtina.',
    next: 'Add your restaurant, your opening hours and your menu. New orders show up on your order board as soon as they are paid.',
    action: 'Set up your restaurant',
  },
  courier: {
    intro:
      'Your courier account is ready. Go online whenever it suits you and we will send you deliveries close to where you are.',
    next: 'Open the courier view, go online and accept your first offer.',
    action: 'Go online',
  },
  admin: {
    intro:
      'Your operations account is ready. You can follow every order, courier and service from one place.',
    next: 'The admin dashboard shows live orders, service health and the message queues.',
    action: 'Open the dashboard',
  },
};

const FOOTER =
  'You are receiving this email because a Dashly account was created with this address.';

/** The welcome email sent after `user.registered`, worded for the account's role. */
export function renderWelcome(data: WelcomeData, ctx: TemplateContext): RenderedEmail {
  const copy = COPY[data.role];
  const link = homeLink(ctx.webUrl, data.role);
  const greeting = `Welcome to Dashly, ${firstName(data.name)}`;
  const subject = 'Welcome to Dashly';

  const html = renderLayout({
    title: subject,
    preheader: copy.intro,
    footerNote: FOOTER,
    body: [
      heading(greeting),
      paragraph(copy.intro),
      paragraph(copy.next, { muted: true }),
      button(copy.action, link),
    ].join('\n'),
  });

  const text = renderText(
    [`${greeting}.`, copy.intro, copy.next, `${copy.action}: ${link}`],
    FOOTER,
  );
  return { subject, html, text };
}
