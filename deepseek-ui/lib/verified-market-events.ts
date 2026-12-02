import { load } from 'cheerio';
import { TtlCache } from './cache';
import { createLogger } from './logger';
import { TIMEOUTS } from './timeouts';

const log = createLogger('verified-market-events');
export const EVENT_WINDOW_MS = 24 * 60 * 60 * 1000;

interface EventInput {
  id: string;
  symbol: string | null;
  kind: string;
  source: string;
  title: string;
  description: string;
  url: string;
  publishedAt: Date;
}

export interface VerifiedEvent extends EventInput {
  firstSeenAt: Date;
}

const filingKinds: Record<string, string> = {
  '2.02': 'earnings',
  '2.01': 'acquisition or disposition',
  '1.01': 'material agreement',
  '1.02': 'terminated agreement',
  '1.03': 'bankruptcy or receivership',
  '5.02': 'leadership change',
};

const macroFeeds = [
  { source: 'Federal Reserve', kind: 'monetary policy', url: 'https://www.federalreserve.gov/feeds/press_monetary.xml' },
  { source: 'Bureau of Labor Statistics', kind: 'inflation', url: 'https://www.bls.gov/feed/cpi.rss' },
  { source: 'Bureau of Labor Statistics', kind: 'employment', url: 'https://www.bls.gov/feed/empsit.rss' },
];

const issuerFeeds: Record<string, string> = {
  AAPL: 'https://www.apple.com/newsroom/rss-feed.rss',
  AMD: 'https://ir.amd.com/rss/news-releases.xml',
};

const secCompanyCache = new TtlCache<{ cik: string; name: string }[]>(24 * 60 * 60 * 1000);
const issuerEventCache = new TtlCache<EventInput[]>(5 * 60 * 1000);
const macroEventCache = new TtlCache<EventInput[]>(5 * 60 * 1000);
let nextSecRequest = 0;

async function secJson(url: string): Promise<unknown> {
  // Space requests within the process and cache results across scans.
  const requestAt = Math.max(Date.now(), nextSecRequest);
  nextSecRequest = requestAt + 500;
  if (requestAt > Date.now()) await new Promise(resolve => setTimeout(resolve, requestAt - Date.now()));
  const response = await fetch(url, {
    headers: {
      'User-Agent': process.env.SEC_USER_AGENT?.trim() || 'Trading Desk (https://github.com/utchas007/aitrading)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(TIMEOUTS.EXTERNAL_API_MS),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`SEC returned HTTP ${response.status}`);
  return response.json();
}

async function getSecEvents(symbol: string, now: number): Promise<EventInput[]> {
  const ticker = symbol === 'BRK.B' ? 'BRK-B' : symbol;
  const lookup = await secCompanyCache.getOrFetch('companies', async () => {
    const data = await secJson('https://www.sec.gov/files/company_tickers.json') as Record<string, {
      ticker: string; cik_str: number;
    }>;
    return Object.values(data).flatMap(row =>
      typeof row?.ticker === 'string' && Number.isInteger(row.cik_str) && row.cik_str > 0
        ? [{ name: row.ticker, cik: String(row.cik_str) }]
        : []);
  });
  const company = lookup.find(row => row.name === ticker);
  if (!company) return [];

  const data = await secJson(`https://data.sec.gov/submissions/CIK${company.cik.padStart(10, '0')}.json`) as {
    filings?: { recent?: Partial<Record<'form' | 'items' | 'accessionNumber' | 'primaryDocument' | 'acceptanceDateTime', string[]>> };
  };
  const recent = data.filings?.recent;
  if (!recent || !Array.isArray(recent.form)) return [];
  return recent.form.flatMap((form, index) => {
    if (form !== '8-K') return [];
    const accession = recent.accessionNumber?.[index];
    const document = recent.primaryDocument?.[index];
    const date = recent.acceptanceDateTime?.[index];
    const items = recent.items?.[index]?.split(',').map(item => item.trim()) ?? [];
    const code = Object.keys(filingKinds).find(key => items.includes(key));
    if (!code || !accession || !/^\d{10}-\d{2}-\d{6}$/.test(accession)
        || !document || !/^[\w.-]+\.html?$/i.test(document) || !date) return [];

    const publishedAt = new Date(date);
    if (!isRecent(publishedAt, now)) return [];
    return [{
      id: `sec:${symbol}:${accession}`,
      symbol,
      kind: filingKinds[code],
      source: 'SEC EDGAR',
      title: `${symbol} filed an 8-K about ${filingKinds[code]}`,
      description: `SEC filing item ${code}. See the filing and its exhibits for the reported figures and details.`,
      url: `https://www.sec.gov/Archives/edgar/data/${company.cik}/${accession.replace(/-/g, '')}/${document}`,
      publishedAt,
    }];
  });
}

function isRecent(publishedAt: Date, now: number): boolean {
  const timestamp = publishedAt.getTime();
  return timestamp <= now && timestamp >= now - EVENT_WINDOW_MS;
}

async function readReleaseFeed(
  feed: { url: string; source: string; kind?: string },
  symbol: string | null,
  now: number,
): Promise<EventInput[]> {
  const response = await fetch(feed.url, { signal: AbortSignal.timeout(TIMEOUTS.HEALTH_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const xml = load(await response.text(), { xml: true });
  const host = new URL(feed.url).hostname;

  return xml('item, entry').toArray().flatMap(node => {
    const item = xml(node);
    const title = item.children('title').first().text().trim();
    const date = item.children('pubDate, published').first().text();
    const publishedAt = new Date(date);
    const url = item.children('link').first().attr('href') ?? item.children('link').first().text();
    const kind = feed.kind ?? (/\b(?:earnings|financial results)\b/i.test(title) ? 'earnings'
      : /\b(?:to acquire|completes acquisition)\b/i.test(title) ? 'acquisition or disposition' : null);
    if (!title || !kind || !isRecent(publishedAt, now) || !url) return [];
    let link: URL;
    try {
      link = new URL(url, feed.url);
    } catch {
      return [];
    }
    if (link.protocol !== 'https:' || link.hostname !== host) return [];
    link.hash = '';
    link.search = '';
    const description = load(item.children('description, summary').first().text()).text().trim().slice(0, 1500);
    // BLS uses the same current-edition URL for successive releases.
    const releaseId = host === 'www.bls.gov' && link.pathname.endsWith('.nr0.htm')
      ? `${link.href}:${publishedAt.toISOString()}`
      : link.href;
    return [{
      id: `release:${releaseId}`,
      symbol,
      kind,
      source: feed.source,
      title: title.slice(0, 500),
      description,
      url: link.href,
      publishedAt,
    }];
  });
}

async function getIssuerEvents(symbol: string, now: number): Promise<EventInput[]> {
  try {
    const secEvents = await getSecEvents(symbol, now);
    if (secEvents.length > 0 || !issuerFeeds[symbol]) return secEvents;
  } catch (error) {
    log.warn('SEC filings unavailable', { symbol, error: String(error) });
  }

  const url = issuerFeeds[symbol];
  if (!url) return [];
  try {
    return await readReleaseFeed({ url, source: `${symbol} issuer newsroom` }, symbol, now);
  } catch (error) {
    log.warn('Issuer feed unavailable', { symbol, error: String(error) });
    return [];
  }
}

async function getMacroEvents(now: number): Promise<EventInput[]> {
  const settled = await Promise.allSettled(macroFeeds.map(feed => readReleaseFeed(feed, null, now)));
  return settled.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    log.warn('Official macro feed unavailable', { feed: macroFeeds[index].kind, error: String(result.reason) });
    return [];
  });
}

export type CatalystEvidence = Pick<VerifiedEvent, 'symbol' | 'publishedAt' | 'firstSeenAt'>;

export function hasVerifiedCatalyst(events: readonly CatalystEvidence[], symbol: string, at: number): boolean {
  return events.some(event => event.symbol === symbol && event.firstSeenAt.getTime() <= at && isRecent(event.publishedAt, at));
}

export async function getVerifiedMarketEvents(symbol: string): Promise<VerifiedEvent[]> {
  const now = Date.now();
  const [company, macro] = await Promise.all([
    issuerEventCache.getOrFetch(symbol, () => getIssuerEvents(symbol, now)),
    macroEventCache.getOrFetch('macro', () => getMacroEvents(now)),
  ]);
  const fresh = [...company, ...macro].filter(event => isRecent(event.publishedAt, now));
  const unique = [...new Map(fresh.map(event => [event.id, event])).values()];
  const observedAt = new Date();
  try {
    const { prisma } = await import('./db');
    if (unique.length) {
      await prisma.$transaction(unique.map(event => prisma.verifiedMarketEvent.upsert({
        where: { id: event.id },
        create: { ...event, firstSeenAt: observedAt },
        update: {},
      })));
    }
    const saved = await prisma.verifiedMarketEvent.findMany({
      where: {
        OR: [{ symbol }, { symbol: null }],
        publishedAt: { gte: new Date(now - EVENT_WINDOW_MS), lte: observedAt },
      },
      orderBy: { publishedAt: 'desc' },
      take: 20,
    });
    // Prefer first-party SEC evidence when a release and filing report the same type of event that day.
    const secReports = new Set(saved.filter(event => event.source === 'SEC EDGAR')
      .map(event => event.kind + event.publishedAt.toISOString().slice(0, 10)));
    return saved.filter(event => !event.source.endsWith('issuer newsroom')
      || !secReports.has(event.kind + event.publishedAt.toISOString().slice(0, 10)));
  } catch (error) {
    log.warn('Verified event archive unavailable', { symbol, error: String(error) });
    return unique.map(event => ({ ...event, firstSeenAt: observedAt }));
  }
}

export function eventNewsInput(events: VerifiedEvent[]) {
  return events.slice(0, 10).map(event => ({
    title: event.title,
    description: event.description,
    source: event.source,
    pubDate: event.publishedAt.toISOString(),
    link: event.url,
  }));
}
