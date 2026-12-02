import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import { withCorrelation } from '@/lib/correlation';

const log = createLogger('api/worldmonitor/news');

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const RSS_REQUEST_TIMEOUT_MS = 4000;

interface NewsItem {
  title: string;
  description: string;
  link: string;
  pubDate: string;
  source: string;
  category?: string;
}

function parseRssXml(xml: string, sourceName: string): NewsItem[] {
  const items: NewsItem[] = [];
  
  // Match both <item> (RSS) and <entry> (Atom) tags
  const itemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  const entryRegex = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
  
  let matches = [...xml.matchAll(itemRegex)];
  const isAtom = matches.length === 0;
  if (isAtom) matches = [...xml.matchAll(entryRegex)];
  
  for (const match of matches.slice(0, 10)) { // Limit to 10 items per feed
    const block = match[1]!;
    
    const title = extractTag(block, 'title');
    if (!title) continue;
    
    let link: string;
    if (isAtom) {
      const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["']/);
      link = hrefMatch?.[1] ?? '';
    } else {
      link = extractTag(block, 'link');
    }
    
    const description = extractTag(block, 'description') || extractTag(block, 'summary') || title;
    
    const pubDateStr = isAtom
      ? (extractTag(block, 'published') || extractTag(block, 'updated'))
      : extractTag(block, 'pubDate');
    const parsedDate = new Date(pubDateStr);
    if (Number.isNaN(parsedDate.getTime())) continue;
    
    items.push({
      title,
      description,
      link,
      pubDate: parsedDate.toISOString(),
      source: sourceName,
      category: 'finance',
    });
  }
  
  return items;
}

function extractTag(xml: string, tag: string): string {
  const cdataRe = new RegExp(`<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`, 'i');
  const plainRe = new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`, 'i');
  
  const cdataMatch = xml.match(cdataRe);
  if (cdataMatch) return cdataMatch[1]!.trim();
  
  const match = xml.match(plainRe);
  return match ? decodeXmlEntities(match[1]!.trim()) : '';
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

export async function GET(req: NextRequest) {
  return withCorrelation(req, async () => {
    const { searchParams } = req.nextUrl;
    const category = searchParams.get('category') || 'markets';
    const requestedLimit = Number.parseInt(searchParams.get('limit') || '50', 10);
    const limit = Number.isFinite(requestedLimit) && requestedLimit >= 0 ? requestedLimit : 50;

    const financeFeeds = [
      { name: 'CNBC', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html' },
      { name: 'Yahoo Finance', url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5EGSPC&region=US&lang=en-US' },
      { name: 'Financial Times', url: 'https://www.ft.com/rss/home' },
      { name: 'MarketWatch', url: 'https://www.marketwatch.com/rss/topstories' },
    ];

    const feedResults = await Promise.all(financeFeeds.map(async feed => {
      try {
        const response = await fetch(feed.url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': 'application/rss+xml, application/xml, text/xml, */*',
          },
          signal: AbortSignal.timeout(RSS_REQUEST_TIMEOUT_MS),
        });
        if (response.ok) return parseRssXml(await response.text(), feed.name);
        log.warn('Publisher RSS returned an error', { feed: feed.name, status: response.status });
      } catch (error) {
        log.warn('Failed to fetch RSS feed', { feed: feed.name, error: String(error) });
      }
      return [];
    }));

    const allNews = feedResults.flat();
    allNews.sort((a, b) => new Date(b.pubDate).getTime() - new Date(a.pubDate).getTime());
    const news = allNews.slice(0, limit);
    return NextResponse.json({
      success: true,
      news,
      category,
      count: news.length,
      note: allNews.length === 0 ? 'No dated headlines available from the publisher feeds' : undefined,
    });
  });
}
