import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { runBacktest, DEFAULT_BACKTEST_CONFIG, BacktestConfig } from '@/lib/backtest';
import { apiError } from '@/lib/api-response';
import { EVENT_REPLAY_DEFAULTS, REPLAY_DAY_MS, REPLAY_LOOKBACK_DAYS, replayVerifiedEvents } from '@/lib/event-replay';
import { EVENT_WINDOW_MS } from '@/lib/verified-market-events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const eventReplayInput = z.object({
  symbol: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9.-]{0,11}$/),
  startDate: z.string().date(),
  endDate: z.string().date(),
  initialCash: z.number().finite().positive().default(EVENT_REPLAY_DEFAULTS.initialCash),
  minConfidence: z.number().min(0).max(100).default(EVENT_REPLAY_DEFAULTS.minConfidence),
  allocation: z.number().positive().max(1).default(EVENT_REPLAY_DEFAULTS.allocation),
  commissionBps: z.number().min(0).max(1_000).default(EVENT_REPLAY_DEFAULTS.commissionBps),
  slippageBps: z.number().min(0).max(1_000).default(EVENT_REPLAY_DEFAULTS.slippageBps),
});

async function compareVerifiedEvents(body: unknown) {
  const parsed = eventReplayInput.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.') ?? 'replay';
    return apiError(`Invalid ${field} for the verified event comparison`, 'VALIDATION_ERROR', { status: 400 });
  }
  const { symbol, startDate, endDate, ...settings } = parsed.data;
  const start = Date.parse(startDate);
  const end = Date.parse(endDate);
  if (end < start) return apiError('endDate must be on or after startDate', 'VALIDATION_ERROR', { status: 400 });

  const { prisma } = await import('@/lib/db');
  const [candles, events] = await Promise.all([
    prisma.priceCandle.findMany({
      where: {
        pair: symbol,
        interval: 1440,
        time: {
          gte: Math.max(-2_147_483_648, (start - REPLAY_LOOKBACK_DAYS * REPLAY_DAY_MS) / 1000),
          lt: Math.min(2_147_483_647, (end + REPLAY_DAY_MS) / 1000),
        },
      },
      select: { time: true, open: true, high: true, low: true, close: true, volume: true },
    }),
    prisma.verifiedMarketEvent.findMany({
      where: {
        symbol,
        publishedAt: { gte: new Date(start - EVENT_WINDOW_MS), lte: new Date(end) },
        firstSeenAt: { lte: new Date(end) },
      },
      select: { symbol: true, publishedAt: true, firstSeenAt: true },
    }),
  ]);
  const bars = candles.map(({ time, ...prices }) => ({ ...prices, timestamp: time * 1000 }));
  const comparison = replayVerifiedEvents(bars, events, { symbol, start, end, ...settings });
  if (!comparison.evaluatedSessions) {
    return apiError(
      `No completed ${symbol} sessions with at least 50 earlier daily bars in this range`,
      'VALIDATION_ERROR',
      { status: 400 },
    );
  }
  return NextResponse.json({ success: true, comparison });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (body?.mode === 'verified-event-comparison') return await compareVerifiedEvents(body);
    const { symbol, startDate, endDate, ...overrides } = body as Partial<BacktestConfig> & {
      startDate?: string;
      endDate?: string;
    };

    if (!symbol)    return apiError('symbol is required',    'VALIDATION_ERROR', { status: 400 });
    if (!startDate) return apiError('startDate is required', 'VALIDATION_ERROR', { status: 400 });
    if (!endDate)   return apiError('endDate is required',   'VALIDATION_ERROR', { status: 400 });

    const start = new Date(startDate);
    const end   = new Date(endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return apiError('startDate and endDate must be valid ISO date strings', 'VALIDATION_ERROR', { status: 400 });
    }
    if (end <= start) {
      return apiError('endDate must be after startDate', 'VALIDATION_ERROR', { status: 400 });
    }

    const config: BacktestConfig = {
      ...DEFAULT_BACKTEST_CONFIG,
      ...overrides,
      symbol,
      startDate: start,
      endDate:   end,
    };

    const result = await runBacktest(config);
    return NextResponse.json({ success: true, ...result });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return apiError(msg, 'INTERNAL_ERROR');
  }
}
