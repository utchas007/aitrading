import { expect, it } from 'vitest';
import { confirmsMacdMomentum, scoreEntrySetup } from '../lib/engine/entry-score';

it('gives matching BUY and SELL setups the same strength', () => {
  const buy = scoreEntrySetup({ overallSignal: 'strong_buy', confidence: 70 }, { signal: 'BUY', confidence: 90 });
  const sell = scoreEntrySetup({ overallSignal: 'strong_sell', confidence: 70 }, { signal: 'SELL', confidence: 90 });
  expect(buy.action).toBe('buy');
  expect(sell.action).toBe('sell');
  expect(sell.confidence).toBe(buy.confidence);
  expect(confirmsMacdMomentum('buy', 0.5)).toBe(true);
  expect(confirmsMacdMomentum('sell', -0.5)).toBe(true);
  expect(confirmsMacdMomentum('sell', 0.5)).toBe(false);
});

it('holds on a neutral or contradictory technical setup', () => {
  expect(scoreEntrySetup({ overallSignal: 'neutral', confidence: 50 }, { signal: 'BUY', confidence: 100 })).toMatchObject({ action: 'hold' });
  expect(scoreEntrySetup({ overallSignal: 'buy', confidence: 80 }, { signal: 'SELL', confidence: 95 })).toMatchObject({ action: 'hold' });
});

it('keeps the technical strength when model confidence is invalid', () => {
  expect(scoreEntrySetup({ overallSignal: 'sell', confidence: 74 }, { signal: 'SELL', confidence: 101 }))
    .toEqual({ action: 'sell', confidence: 74 });
});
