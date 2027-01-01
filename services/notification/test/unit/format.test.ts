import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  firstName,
  formatDayAndTime,
  formatMoney,
  shortOrderId,
} from '../../src/email/format.js';

describe('formatMoney', () => {
  it.each([
    [940, 'EUR', '€9.40'],
    [1450, 'EUR', '€14.50'],
    [400, 'EUR', '€4.00'],
    [123450, 'EUR', '€1,234.50'],
    [0, 'EUR', '€0.00'],
    [5, 'EUR', '€0.05'],
  ])('formats %i %s as %j', (minor, currency, expected) => {
    expect(formatMoney(minor, currency)).toBe(expected);
  });
});

describe('formatDayAndTime', () => {
  it('shows Prishtina time, whatever the server time zone', () => {
    // 12:31 UTC is 13:31 in Prishtina in winter.
    expect(formatDayAndTime('2026-12-21T12:31:00.000Z')).toBe('21 December at 13:31');
  });
});

describe('small helpers', () => {
  it('shortens an order id the way the web app does', () => {
    expect(shortOrderId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe('28950E');
  });

  it('escapes HTML', () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'y'`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;',
    );
  });

  it('picks a first name for greetings', () => {
    expect(firstName('Arta Krasniqi')).toBe('Arta');
    expect(firstName('   ')).toBe('there');
  });
});
