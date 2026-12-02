import { TIMEOUTS } from './timeouts';

interface YahooChartMeta {
  regularMarketPrice?: number;
  chartPreviousClose?: number;
  previousClose?: number;
  regularMarketTime?: number;
  currency?: string;
  regularMarketVolume?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
}

function isPositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export async function fetchYahooQuote(symbol: string, timeoutMs: number = TIMEOUTS.TICKER_MS) {
  const yahooSymbol = symbol === 'BRK.B' ? 'BRK-B' : symbol;
  // chartPreviousClose is the close before the requested range.
  const response = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=1d`,
    {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TradingBot/1.0)' },
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  if (!response.ok) return null;

  const data: { chart?: { result?: Array<{ meta?: YahooChartMeta }> } } = await response.json();
  const meta = data.chart?.result?.[0]?.meta;
  if (!isPositiveNumber(meta?.regularMarketPrice)) return null;

  const price = meta.regularMarketPrice;
  const prevClose = [meta.chartPreviousClose, meta.previousClose].find(isPositiveNumber) ?? null;
  const change = prevClose === null ? null : price - prevClose;
  const changePercent = prevClose === null ? null : ((price / prevClose) - 1) * 100;
  const quoteTime = new Date((meta.regularMarketTime ?? NaN) * 1000);

  return {
    price,
    prevClose,
    change,
    changePercent,
    currency: meta.currency,
    timestamp: Number.isFinite(quoteTime.getTime()) ? quoteTime.toISOString() : null,
    volume: meta.regularMarketVolume ?? null,
    dayHigh: meta.regularMarketDayHigh,
    dayLow: meta.regularMarketDayLow,
  };
}
