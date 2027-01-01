/** A finished email, ready for any provider. */
export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/** Names of the emails this service sends; stored in `email_log` and used as a metric label. */
export type TemplateName = 'welcome' | 'order_confirmed' | 'refund_issued' | 'order_delivered';

/** Settings every template needs. */
export interface TemplateContext {
  /** Public address of the web app, for links. */
  webUrl: string;
}
