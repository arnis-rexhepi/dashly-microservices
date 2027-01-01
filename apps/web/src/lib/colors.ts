/**
 * Brand colours for the few places that cannot read our CSS variables: the Stripe
 * payment form, map markers drawn as SVG strings and the browser theme colour.
 * Keep these in step with the tokens in globals.css.
 */
export const COLORS = {
  brand: '#E8412C',
  brandStrong: '#D63A25',
  ink: '#141414',
  inkMuted: '#5F5F5F',
  inkFaint: '#8A8A8A',
  hairline: '#EBEBEB',
  hairlineStrong: '#DCDCDC',
  success: '#15803D',
  danger: '#A3231A',
  white: '#FFFFFF',
} as const;
