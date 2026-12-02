import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../app/api/trading/backtest/route';
import { EVENT_REPLAY_DEFAULTS, REPLAY_DAY_MS, replayVerifiedEvents } from '../lib/event-replay';

const { analyzeTechnicalIndicators, priceCandles, events } = vi.hoisted(() => ({
  analyzeTechnicalIndicators: vi.fn(),
  priceCandles: vi.fn(),
  events: vi.fn(),
}));

vi.mock('../lib/technical-indicators', () => ({ analyzeTechnicalIndicators }));
vi.mock('../lib/db', () => ({
  prisma: {
    priceCandle: { findMany: priceCandles },
    verifiedMarketEvent: { findMany: events },
  },
}));

const session = Date.parse('2025-11-25T00:00:00Z');
const now = session + 2 * REPLAY_DAY_MS;
const bars = Array.from({ length: 51 }, (_, i) => ({
  timestamp: session - (50 - i) * REPLAY_DAY_MS,
  open: 100,
  high: 111,
  low: 89,
  close: i === 50 ? 110 : 100,
  volume: 1_000_000,
}));
const config = {
  ...EVENT_REPLAY_DEFAULTS,
  symbol: 'AAPL',
  start: session,
  end: session,
  initialCash: 10_000,
  allocation: 1,
};
const catalyst = {
  symbol: 'AAPL',
  publishedAt: new Date(session - 7_200_000),
  firstSeenAt: new Date(session - 3_600_000),
};

beforeEach(() => {
  vi.clearAllMocks();
  analyzeTechnicalIndicators.mockReturnValue({ overallSignal: 'buy', confidence: 85 });
});

it('uses preceding bars and requires point-in-time issuer evidence', () => {
  const result = replayVerifiedEvents(bars, [
    { ...catalyst, firstSeenAt: new Date(session + 1) },
    { ...catalyst, publishedAt: new Date(session + 1) },
    { ...catalyst, symbol: 'AMD' },
  ], config, now);

  expect(analyzeTechnicalIndicators).toHaveBeenCalledTimes(1);
  expect(analyzeTechnicalIndicators).toHaveBeenCalledWith(bars.slice(0, 50));
  expect(result.evaluatedSessions).toBe(1);
  expect(result.sessionsWithCatalyst).toBe(0);
  expect(result.baseline.trades).toBe(1);
  expect(result.withVerifiedEvent.trades).toBe(0);
});

it.each([
  { trend: 'buy', close: 110 },
  { trend: 'sell', close: 90 },
])('charges adverse fills and commission for a $trend', ({ trend, close }) => {
  analyzeTechnicalIndicators.mockReturnValue({ overallSignal: trend, confidence: 85 });
  const prices = [...bars.slice(0, 50), { ...bars[50], close }];
  const result = replayVerifiedEvents(prices, [catalyst], config, now);
  const zeroCosts = replayVerifiedEvents(prices, [catalyst], { ...config, commissionBps: 0, slippageBps: 0 }, now);

  expect(result.sessionsWithCatalyst).toBe(1);
  expect(result.baseline.trades).toBe(1);
  expect(result.baseline).toEqual(result.withVerifiedEvent);
  expect(result.baseline.netPnl).toBeLessThan(zeroCosts.baseline.netPnl);
  expect(result.baseline.estimatedCosts).toBeGreaterThan(0);
  expect(zeroCosts.baseline.netPnl).toBe(1_000);
});

it('deduplicates daily provider timestamps and skips the current Eastern session', () => {
  const duplicate = { ...bars[50], timestamp: session + 50_400_000 };
  const prices = [...bars, duplicate];
  const currentSession = session + 57_600_000;
  expect(replayVerifiedEvents(prices, [], config, currentSession).evaluatedSessions).toBe(0);
  expect(replayVerifiedEvents(prices, [], config, now).evaluatedSessions).toBe(1);
});

it('serves the comparison through the backtest API', async () => {
  priceCandles.mockResolvedValue(bars.map(({ timestamp, ...prices }) => ({ ...prices, time: timestamp / 1000 })));
  events.mockResolvedValue([catalyst]);
  const request = new NextRequest('http://localhost/api/trading/backtest', {
    method: 'POST',
    body: JSON.stringify({
      mode: 'verified-event-comparison',
      symbol: 'aapl',
      startDate: '2025-11-25',
      endDate: '2025-11-25',
    }),
  });
  const response = await POST(request);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    success: true,
    comparison: {
      symbol: 'AAPL',
      evaluatedSessions: 1,
      sessionsWithCatalyst: 1,
      baseline: { trades: 1 },
      withVerifiedEvent: { trades: 1 },
    },
  });
});
