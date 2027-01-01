import { escapeHtml, formatMoney } from './format.js';

/**
 * Building blocks for the HTML emails. Email clients (Gmail, Outlook) ignore most
 * modern CSS, so everything here is a table with inline styles, a fixed 600px
 * width and web-safe fonts. Every piece of dynamic text is escaped by the caller
 * through these helpers, never pasted in raw.
 */

/** Brand colours, the same tokens the web app uses. */
export const BRAND = {
  name: 'Dashly',
  page: '#F4F4F4',
  surface: '#FFFFFF',
  sunken: '#F6F6F6',
  ink: '#141414',
  muted: '#5C5C5C',
  faint: '#8A8A8A',
  hairline: '#E8E8E8',
  // Buttons use the deeper red so white text on them stays readable.
  brand: '#E8412C',
  brandStrong: '#D63A25',
  brandInk: '#B8301D',
} as const;

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;

/** A line of an order as shown in an email. */
export interface EmailOrderLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface LayoutOptions {
  /** Browser tab and inbox title. */
  title: string;
  /** The grey preview line inboxes show next to the subject. */
  preheader: string;
  /** Inner HTML of the white card, built from the helpers below. */
  body: string;
  /** Why the person gets this email, shown in the footer. */
  footerNote: string;
}

/** Wraps a body in the branded page: wordmark, white card and footer. */
export function renderLayout({ title, preheader, body, footerNote }: LayoutOptions): string {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:${BRAND.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.page};">
<tr>
<td align="center" style="padding:32px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr>
<td style="padding:0 8px 20px 8px;font-family:${FONT};font-size:24px;line-height:28px;font-weight:700;letter-spacing:-0.6px;color:${BRAND.ink};">
dashly<span style="color:${BRAND.brand};">.</span>
</td>
</tr>
<tr>
<td style="background-color:${BRAND.surface};border:1px solid ${BRAND.hairline};border-radius:16px;padding:36px 36px 32px 36px;font-family:${FONT};color:${BRAND.ink};">
${body}
</td>
</tr>
<tr>
<td style="padding:24px 8px 0 8px;font-family:${FONT};font-size:12px;line-height:18px;color:${BRAND.faint};">
${escapeHtml(footerNote)}<br>
${BRAND.name} &middot; Food from the best kitchens in Prishtina, delivered.
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>
`;
}

/** Small label above the heading, for example "Order 0F8FAD5B". */
export function eyebrow(text: string): string {
  return `<p style="margin:0 0 8px 0;font-size:13px;line-height:18px;font-weight:600;color:${BRAND.brandInk};">${escapeHtml(text)}</p>`;
}

export function heading(text: string): string {
  return `<h1 style="margin:0 0 16px 0;font-size:24px;line-height:30px;font-weight:700;letter-spacing:-0.3px;color:${BRAND.ink};">${escapeHtml(text)}</h1>`;
}

/** A paragraph of plain text. */
export function paragraph(text: string, options: { muted?: boolean } = {}): string {
  const color = options.muted ? BRAND.muted : BRAND.ink;
  return `<p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:${color};">${escapeHtml(text)}</p>`;
}

/**
 * A button that also works in Outlook: the colour sits on the table cell, so it
 * shows even where the link's padding and radius are ignored.
 */
export function button(label: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 8px 0;">
<tr>
<td align="center" bgcolor="${BRAND.brandStrong}" style="border-radius:999px;background-color:${BRAND.brandStrong};">
<a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:999px;">${escapeHtml(label)}</a>
</td>
</tr>
</table>`;
}

/** A thin rule between sections. */
export function divider(): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;"><tr><td style="border-top:1px solid ${BRAND.hairline};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;
}

/** Label and value pairs, for example "Deliver to" and the address. */
export function details(rows: readonly (readonly [label: string, value: string])[]): string {
  const cells = rows
    .map(
      ([label, value]) => `<tr>
<td valign="top" style="padding:0 16px 10px 0;width:120px;font-size:13px;line-height:20px;color:${BRAND.muted};">${escapeHtml(label)}</td>
<td valign="top" style="padding:0 0 10px 0;font-size:14px;line-height:20px;color:${BRAND.ink};">${escapeHtml(value)}</td>
</tr>`,
    )
    .join('\n');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">\n${cells}\n</table>`;
}

/** The items of an order with line totals and a bold total row. */
export function orderTable(
  lines: readonly EmailOrderLine[],
  total: number,
  currency: string,
  totalLabel = 'Total',
): string {
  const rows = lines
    .map(
      (line) => `<tr>
<td valign="top" style="padding:10px 12px 10px 0;width:36px;font-size:14px;line-height:20px;font-weight:600;color:${BRAND.muted};white-space:nowrap;">${line.quantity}&times;</td>
<td valign="top" style="padding:10px 12px 10px 0;font-size:14px;line-height:20px;color:${BRAND.ink};">${escapeHtml(line.name)}</td>
<td valign="top" align="right" style="padding:10px 0;font-size:14px;line-height:20px;color:${BRAND.ink};white-space:nowrap;">${escapeHtml(formatMoney(line.unitPrice * line.quantity, currency))}</td>
</tr>`,
    )
    .join('\n');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.sunken};border-radius:12px;">
<tr><td style="padding:6px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${rows}
<tr>
<td colspan="2" style="padding:12px 12px 10px 0;border-top:1px solid ${BRAND.hairline};font-size:15px;line-height:20px;font-weight:700;color:${BRAND.ink};">${escapeHtml(totalLabel)}</td>
<td align="right" style="padding:12px 0 10px 0;border-top:1px solid ${BRAND.hairline};font-size:15px;line-height:20px;font-weight:700;color:${BRAND.ink};white-space:nowrap;">${escapeHtml(formatMoney(total, currency))}</td>
</tr>
</table>
</td></tr>
</table>`;
}

/** Plain-text version of the order lines, aligned for monospace and proportional fonts alike. */
export function orderLinesText(
  lines: readonly EmailOrderLine[],
  total: number,
  currency: string,
  totalLabel = 'Total',
): string {
  const items = lines.map(
    (line) =>
      `  ${line.quantity} x ${line.name} - ${formatMoney(line.unitPrice * line.quantity, currency)}`,
  );
  return [...items, `  ${totalLabel}: ${formatMoney(total, currency)}`].join('\n');
}

/** Joins plain-text sections with blank lines and adds the footer. */
export function renderText(sections: readonly string[], footerNote: string): string {
  return (
    [
      ...sections,
      '--',
      footerNote,
      `${BRAND.name} - Food from the best kitchens in Prishtina, delivered.`,
    ].join('\n\n') + '\n'
  );
}
