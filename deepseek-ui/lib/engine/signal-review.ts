import type { IBTicker } from '../ib-client';
import type { EntryAction } from './entry-score';

export interface SignalCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface SignalReview {
  symbol: string;
  action: EntryAction;
  candidate: EntryAction;
  confidence: number;
  reviewedAt: string;
  checks: SignalCheck[];
  sources: Array<{ title: string; source: string; url: string; publishedAt: string; firstSeenAt: string }>;
}

const marketDataLabels: Record<number, string> = {
  1: 'Live',
  2: 'Frozen',
  3: 'Delayed',
  4: 'Delayed-frozen',
};

function positive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function limitFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return positive(parsed) ? parsed : fallback;
}

export function reviewQuote(
  quote: IBTicker | undefined,
  levels: { action: EntryAction; entryPrice: number; stopLoss: number; takeProfit: number },
  now = Date.now(),
): SignalCheck[] {
  if (!quote) return [{ label: 'Broker quote', passed: false, detail: 'Interactive Brokers quote unavailable' }];

  const mode = quote.market_data_type == null ? 'Unknown' : marketDataLabels[quote.market_data_type] ?? 'Unknown';
  const timestamp = quote.quote_timestamp;
  const tickTime = timestamp ? Date.parse(timestamp) : NaN;
  const maxAgeMs = limitFromEnv(process.env.MAX_ENTRY_QUOTE_AGE_MS, 120_000);
  const age = now - tickTime;
  const price = quote.last;
  const validPrice = positive(price);
  const lower = Math.min(levels.stopLoss, levels.takeProfit);
  const upper = Math.max(levels.stopLoss, levels.takeProfit);
  const validDirection = (levels.action === 'buy' && levels.stopLoss < levels.takeProfit)
    || (levels.action === 'sell' && levels.takeProfit < levels.stopLoss);
  const withinPlan = validDirection && positive(lower) && validPrice && price > lower
    && price < upper && levels.entryPrice > lower && levels.entryPrice < upper;
  const bid = quote.bid;
  const ask = quote.ask;
  const spreadBps = positive(bid) && positive(ask) && ask >= bid ? ((ask - bid) / ((ask + bid) / 2)) * 10_000 : null;
  const maxSpreadBps = limitFromEnv(process.env.MAX_ENTRY_SPREAD_BPS, 50);
  const halted = (quote.halted ?? 0) > 0;

  return [
    { label: 'Market data', passed: quote.market_data_type === 1, detail: `${mode} IB quote` },
    { label: 'Quote freshness', passed: age >= 0 && age <= maxAgeMs, detail: timestamp ? `${timestamp} (IB tick received, limit ${maxAgeMs / 1000}s)` : 'Tick receipt time unavailable' },
    { label: 'Price and order levels', passed: withinPlan, detail: validPrice ? `Last ${price.toFixed(2)}, plan ${lower.toFixed(2)}–${upper.toFixed(2)}` : 'Last traded price unavailable' },
    { label: 'Reported volume', passed: positive(quote.volume), detail: positive(quote.volume) ? `${quote.volume} reported` : 'Positive trade volume unavailable' },
    { label: 'Bid–ask spread', passed: spreadBps !== null && spreadBps <= maxSpreadBps, detail: spreadBps === null ? 'Two-sided quote unavailable' : `${bid} bid / ${ask} ask, ${spreadBps.toFixed(1)} bps, limit ${maxSpreadBps} bps` },
    { label: 'Trading status', passed: !halted, detail: halted ? 'Broker reports a halt' : 'Broker reports no halt flag' },
  ];
}
