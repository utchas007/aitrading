import { afterEach, expect, it, vi } from 'vitest';
import { eventNewsInput, getVerifiedMarketEvents, hasVerifiedCatalyst, type VerifiedEvent } from '../lib/verified-market-events';

const { upsert, findMany, transaction } = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('../lib/db', () => ({
  prisma: { verifiedMarketEvent: { upsert, findMany }, $transaction: transaction },
}));

afterEach(() => vi.unstubAllGlobals());

it('archives official events and distinguishes releases that reuse a BLS URL', async () => {
  const publishedAt = new Date(Date.now() - 60_000);
  const previousRelease = new Date(publishedAt.getTime() - 3_600_000);
  const records: VerifiedEvent[] = [];
  upsert.mockImplementation(({ create }) => {
    if (!records.some(event => event.id === create.id)) records.push(create);
    return Promise.resolve();
  });
  findMany.mockImplementation(async () => records);
  transaction.mockImplementation((writes: Promise<unknown>[]) => Promise.all(writes));
  vi.stubGlobal('fetch', vi.fn(async input => {
    const url = String(input);
    if (url.includes('company_tickers')) return Response.json({ 0: { ticker: 'AAPL', cik_str: 320193 } });
    if (url.includes('CIK0000320193')) return Response.json({ filings: { recent: {
      form: ['8-K', '8-K'],
      items: ['2.02,9.01', '9.01'],
      accessionNumber: ['0000320193-26-000001', '0000320193-26-000002'],
      primaryDocument: ['aapl-8k.htm', 'exhibit.htm'],
      acceptanceDateTime: [publishedAt.toISOString(), publishedAt.toISOString()],
    } } });
    if (url.includes('press_monetary')) return new Response(`
      <rss><channel><item>
        <title>Monetary policy statement</title><link>https://www.federalreserve.gov/newsevents/release.htm</link>
        <pubDate>${publishedAt.toUTCString()}</pubDate>
      </item></channel></rss>`);
    if (url.includes('/feed/cpi.rss')) return new Response(`
      <rss><channel>${[publishedAt, previousRelease].map((date, i) => `
        <item>
          <title>CPI release ${i + 1}</title><link>https://www.bls.gov/news.release/cpi.nr0.htm</link>
          <pubDate>${date.toUTCString()}</pubDate>
        </item>`).join('')}
      </channel></rss>`);
    return new Response(null, { status: 503 });
  }));

  const events = await getVerifiedMarketEvents('AAPL');
  expect(events).toEqual(expect.arrayContaining([
    expect.objectContaining({
      symbol: 'AAPL', kind: 'earnings', source: 'SEC EDGAR',
      url: 'https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/aapl-8k.htm',
    }),
    expect.objectContaining({ symbol: null, source: 'Federal Reserve' }),
  ]));
  expect(events).toHaveLength(4);
  const cpi = events.filter(event => event.kind === 'inflation');
  expect(cpi).toHaveLength(2);
  expect(cpi[0].id).not.toBe(cpi[1].id);
  expect(eventNewsInput(events)[0]).toHaveProperty('link', events[0].url);
  expect(upsert.mock.calls.every(([args]) => Object.keys(args.update).length === 0)).toBe(true);
});

it('requires matching company evidence that was available at the decision time', () => {
  const at = new Date('2026-12-02T15:00:00Z').getTime();
  const event = {
    id: 'example', symbol: 'AAPL', kind: 'earnings', source: 'SEC EDGAR',
    title: 'Example filing', description: '', url: 'https://www.sec.gov/example',
    publishedAt: new Date(at - 3600_000), firstSeenAt: new Date(at - 1000),
  };
  expect(hasVerifiedCatalyst([event], 'AAPL', at)).toBe(true);
  expect(hasVerifiedCatalyst([event], 'NVDA', at)).toBe(false);
  expect(hasVerifiedCatalyst([{ ...event, symbol: null }], 'AAPL', at)).toBe(false);
  expect(hasVerifiedCatalyst([{ ...event, firstSeenAt: new Date(at + 1000) }], 'AAPL', at)).toBe(false);
});
