import { AGREEMENT_CONFIDENCE_BOOST, AI_WEIGHT, TECHNICAL_WEIGHT } from '../constants';
import type { TechnicalSignals } from '../technical-indicators';

export type EntryAction = 'buy' | 'sell' | 'hold';

interface EntrySetup {
  action: EntryAction;
  confidence: number;
  reason?: string;
}

export function scoreEntrySetup(
  technicals: Pick<TechnicalSignals, 'overallSignal' | 'confidence'>,
  opinion?: { signal?: unknown; confidence?: unknown } | null,
): EntrySetup {
  const signal = technicals.overallSignal;
  const confidence = Number.isFinite(technicals.confidence) ? Math.max(0, Math.min(100, technicals.confidence)) : 0;
  const action = signal === 'buy' || signal === 'strong_buy' ? 'buy'
    : signal === 'sell' || signal === 'strong_sell' ? 'sell'
    : 'hold';
  if (action === 'hold') return { action, confidence: 0, reason: 'No directional technical setup' };

  const direction = opinion?.signal;
  const strength = opinion?.confidence;
  if ((direction !== 'BUY' && direction !== 'SELL')
      || typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 100) {
    return { action, confidence };
  }
  if (direction !== action.toUpperCase()) {
    return { action: 'hold', confidence: 0, reason: 'Model interpretation and technical direction disagree' };
  }

  const blended = Math.round(confidence * TECHNICAL_WEIGHT + strength * AI_WEIGHT);
  return { action, confidence: Math.min(100, blended + AGREEMENT_CONFIDENCE_BOOST) };
}

export function confirmsMacdMomentum(action: Exclude<EntryAction, 'hold'>, histogram: number): boolean {
  return action === 'buy' ? histogram > 0 : histogram < 0;
}
