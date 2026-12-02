import { analyzeTechnicalIndicators, type PriceData } from './technical-indicators';
import { DEFAULT_MIN_CONFIDENCE, DEFAULT_RISK_PER_TRADE } from './constants';
import { scoreEntrySetup } from './engine/entry-score';
import { hasVerifiedCatalyst, type CatalystEvidence } from './verified-market-events';

export const REPLAY_DAY_MS = 86_400_000;
export const REPLAY_LOOKBACK_DAYS = 160;
const WARMUP_BARS = 50;
const INDICATOR_WINDOW = 100;
const easternDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const EVENT_REPLAY_DEFAULTS = {
  initialCash: 100_000,
  minConfidence: DEFAULT_MIN_CONFIDENCE,
  allocation: DEFAULT_RISK_PER_TRADE,
  commissionBps: 5,
  slippageBps: 10,
};

type ReplayConfig = typeof EVENT_REPLAY_DEFAULTS & { symbol: string; start: number; end: number };

interface ReplayMetrics {
  trades: number;
  wins: number;
  netPnl: number;
  returnPercent: number;
  maxDrawdownPercent: number;
  estimatedCosts: number;
}

export interface EventReplayResult {
  symbol: string;
  evaluatedSessions: number;
  sessionsWithCatalyst: number;
  commissionBps: number;
  slippageBps: number;
  baseline: ReplayMetrics;
  withVerifiedEvent: ReplayMetrics;
}

interface ReplayAccount {
  equity: number;
  peak: number;
  trades: number;
  wins: number;
  maxDrawdownPercent: number;
  estimatedCosts: number;
}

function createReplayAccount(cash: number): ReplayAccount {
  return { equity: cash, peak: cash, trades: 0, wins: 0, maxDrawdownPercent: 0, estimatedCosts: 0 };
}

function simulateSession(
  account: ReplayAccount,
  bar: PriceData,
  direction: 1 | -1,
  config: ReplayConfig,
): void {
  const slippage = config.slippageBps / 10_000;
  const commission = config.commissionBps / 10_000;
  const entry = bar.open * (1 + direction * slippage);
  const exit = bar.close * (1 - direction * slippage);
  const shares = Math.floor(account.equity * config.allocation / (entry * (1 + commission)));
  if (shares < 1) return;

  const fees = (entry + exit) * shares * commission;
  const pnl = (exit - entry) * shares * direction - fees;
  account.equity += pnl;
  account.peak = Math.max(account.peak, account.equity);
  account.maxDrawdownPercent = Math.max(account.maxDrawdownPercent, (1 - account.equity / account.peak) * 100);
  account.estimatedCosts += fees + (bar.open + bar.close) * shares * slippage;
  account.trades++;
  if (pnl > 0) account.wins++;
}

function summarize(account: ReplayAccount, initialCash: number): ReplayMetrics {
  const netPnl = account.equity - initialCash;
  return {
    trades: account.trades,
    wins: account.wins,
    netPnl,
    returnPercent: netPnl / initialCash * 100,
    maxDrawdownPercent: account.maxDrawdownPercent,
    estimatedCosts: account.estimatedCosts,
  };
}

export function replayVerifiedEvents(
  bars: PriceData[],
  events: CatalystEvidence[],
  config: ReplayConfig,
  now = Date.now(),
): EventReplayResult {
  const today = Date.parse(easternDate.format(now));
  const sessions = new Map<number, PriceData>();
  for (const bar of [...bars].sort((a, b) => a.timestamp - b.timestamp)) {
    if (![bar.timestamp, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)
        || bar.low <= 0 || bar.open < bar.low || bar.open > bar.high || bar.close < bar.low || bar.close > bar.high
        || bar.volume < 0) continue;
    // Daily bars from IB and Yahoo can use different timestamps for the same session date.
    const date = Math.floor(bar.timestamp / REPLAY_DAY_MS) * REPLAY_DAY_MS;
    if (date < today && !sessions.has(date)) sessions.set(date, { ...bar, timestamp: date });
  }

  const daily = [...sessions.values()];
  const baseline = createReplayAccount(config.initialCash);
  const withVerifiedEvent = createReplayAccount(config.initialCash);
  let evaluatedSessions = 0;
  let sessionsWithCatalyst = 0;

  for (let i = WARMUP_BARS; i < daily.length; i++) {
    const bar = daily[i];
    if (bar.timestamp < config.start || bar.timestamp > config.end) continue;
    evaluatedSessions++;
    // Use the start of the recorded date as a conservative cutoff for both data sources.
    const hasEvent = hasVerifiedCatalyst(events, config.symbol, bar.timestamp);
    if (hasEvent) sessionsWithCatalyst++;

    const precedingBars = daily.slice(Math.max(0, i - INDICATOR_WINDOW), i);
    const setup = scoreEntrySetup(analyzeTechnicalIndicators(precedingBars));
    if (setup.action === 'hold' || setup.confidence < config.minConfidence) continue;

    const direction = setup.action === 'buy' ? 1 : -1;
    simulateSession(baseline, bar, direction, config);
    if (hasEvent) simulateSession(withVerifiedEvent, bar, direction, config);
  }

  return {
    symbol: config.symbol,
    evaluatedSessions,
    sessionsWithCatalyst,
    commissionBps: config.commissionBps,
    slippageBps: config.slippageBps,
    baseline: summarize(baseline, config.initialCash),
    withVerifiedEvent: summarize(withVerifiedEvent, config.initialCash),
  };
}
