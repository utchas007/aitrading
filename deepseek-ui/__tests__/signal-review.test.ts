import { expect, it } from 'vitest';
import { reviewQuote } from '../lib/engine/signal-review';
import type { IBTicker } from '../lib/ib-client';

const now = Date.parse('2026-12-02T16:00:00Z');
const levels = { action: 'buy' as const, entryPrice: 100, stopLoss: 95, takeProfit: 110 };
const quote: IBTicker = {
  symbol: 'AAPL', last: 100, bid: 99.99, ask: 100.01, close: 99,
  volume: 300_000, halted: 0, timestamp: new Date(now).toISOString(),
  quote_timestamp: new Date(now - 2_000).toISOString(), market_data_type: 1,
};

it('passes a fresh two-sided live quote and valid plan levels', () => {
  expect(reviewQuote(quote, levels, now).every(check => check.passed)).toBe(true);
  expect(reviewQuote(quote, { ...levels, action: 'sell', stopLoss: 110, takeProfit: 95 }, now).every(check => check.passed)).toBe(true);
  expect(reviewQuote(quote, { ...levels, action: 'sell' }, now).find(check => check.label === 'Price and order levels')?.passed).toBe(false);
});

it('reports frozen, stale, and wide quote evidence distinctly', () => {
  const results = reviewQuote({
    ...quote, market_data_type: 2, quote_timestamp: new Date(now - 180_000).toISOString(), bid: 97,
  }, levels, now).filter(check => !check.passed).map(check => check.label);
  expect(results).toEqual(['Market data', 'Quote freshness', 'Bid–ask spread']);
});

it('requires positive trade volume and recognizes the absence of broker metadata', () => {
  const checks = reviewQuote({ ...quote, market_data_type: undefined, quote_timestamp: undefined, volume: 0 }, levels, now);
  expect(checks.filter(c => !c.passed).map(c => c.label)).toEqual(['Market data', 'Quote freshness', 'Reported volume']);
});
