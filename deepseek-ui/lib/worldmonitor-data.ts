/**
 * World Monitor Data Integration
 * Extracts market-relevant data from World Monitor for trading analysis
 */

import { TIMEOUTS } from '@/lib/timeouts';
import { createLogger } from '@/lib/logger';
import { fetchYahooQuote } from '@/lib/yahoo-quote';

const log = createLogger('worldmonitor');

const WORLDMONITOR_URL = process.env.WORLDMONITOR_URL || 'http://localhost:3000';

// ─── Interfaces ─────────────────────────────────────────────────────────────

export interface CommodityQuote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  timestamp?: string | null;
}

export interface GlobalIndex {
  symbol: string;
  name: string;
  region: string;
  price: number;
  change: number;
  changePercent: number;
  timestamp?: string | null;
}

export interface ConflictEvent {
  id: string;
  country: string;
  region: string;
  type: string;
  fatalities: number;
  date: string;
  description: string;
}

export interface GeopoliticalRisk {
  level: 'low' | 'medium' | 'high' | 'extreme' | 'unavailable';
  score: number | null;
  headlineCount: number;
  hotspots: string[];
  marketImpact: string;
  affectedSectors: string[];
}

export interface EnergyData {
  oilPrice: number;
  oilChange: number;
  gasPrice: number;
  gasChange: number;
  inventoryChange?: number;
  opecNews?: string[];
}

export interface WorldMonitorSummary {
  timestamp: string;
  commodities: CommodityQuote[];
  globalIndices: GlobalIndex[];
  geopoliticalRisk: GeopoliticalRisk;
  energy: EnergyData;
  breakingNews: string[];
  marketMovers: string[];
}

// ─── Data Fetchers ──────────────────────────────────────────────────────────

/**
 * Fetch commodity prices (Oil, Gold, Silver, Natural Gas)
 */
export async function fetchCommodityPrices(): Promise<CommodityQuote[]> {
  try {
    // Try Yahoo Finance for commodities
    const symbols = ['CL=F', 'GC=F', 'SI=F', 'NG=F']; // Oil, Gold, Silver, NatGas
    const names = ['Crude Oil (WTI)', 'Gold', 'Silver', 'Natural Gas'];
    
    const quotes: CommodityQuote[] = [];
    
    for (let i = 0; i < symbols.length; i++) {
      try {
        const quote = await fetchYahooQuote(symbols[i]);
        if (!quote || quote.change === null || quote.changePercent === null) continue;
        quotes.push({
          symbol: symbols[i],
          name: names[i],
          price: quote.price,
          change: quote.change,
          changePercent: quote.changePercent,
          currency: quote.currency ?? 'USD',
          timestamp: quote.timestamp,
        });
      } catch {
        // Skip failed symbols
      }
    }
    
    return quotes;
  } catch (error) {
    log.error('Failed to fetch commodity prices', { error: String(error) });
    return [];
  }
}

/**
 * Fetch global market indices
 */
export async function fetchGlobalIndices(): Promise<GlobalIndex[]> {
  try {
    const indices = [
      { symbol: '^GSPC', name: 'S&P 500', region: 'US' },
      { symbol: '^DJI', name: 'Dow Jones', region: 'US' },
      { symbol: '^IXIC', name: 'NASDAQ', region: 'US' },
      { symbol: '^FTSE', name: 'FTSE 100', region: 'UK' },
      { symbol: '^GDAXI', name: 'DAX', region: 'Germany' },
      { symbol: '^N225', name: 'Nikkei 225', region: 'Japan' },
      { symbol: '^HSI', name: 'Hang Seng', region: 'Hong Kong' },
    ];
    
    const results: GlobalIndex[] = [];
    
    for (const idx of indices) {
      try {
        const quote = await fetchYahooQuote(idx.symbol);
        if (!quote || quote.change === null || quote.changePercent === null) continue;
        results.push({
          ...idx,
          price: quote.price,
          change: quote.change,
          changePercent: quote.changePercent,
          timestamp: quote.timestamp,
        });
      } catch {
        // Skip failed indices
      }
    }
    
    return results;
  } catch (error) {
    log.error('Failed to fetch global indices', { error: String(error) });
    return [];
  }
}

/**
 * Fetch breaking financial news
 */
export async function fetchBreakingNews(limit = 10): Promise<string[]> {
  try {
    const nextjsUrl = process.env.NEXTJS_URL || 'http://localhost:3001';
    const res = await fetch(`${nextjsUrl}/api/worldmonitor/news?category=markets&limit=${limit}`, {
      signal: AbortSignal.timeout(TIMEOUTS.HEALTH_MS),
    });
    
    if (res.ok) {
      const data = await res.json();
      if (data.success && !data.note && Array.isArray(data.news)) {
        return data.news.map((n: { source: string; title: string }) => `[${n.source}] ${n.title}`);
      }
    }
    
    return [];
  } catch {
    return [];
  }
}

/**
 * Estimate geopolitical risk from publisher headline keywords.
 */
export async function calculateGeopoliticalRisk(news?: string[]): Promise<GeopoliticalRisk> {
  const headlines = news ?? await fetchBreakingNews(30);
  if (headlines.length === 0) {
    return {
      level: 'unavailable',
      score: null,
      headlineCount: 0,
      hotspots: [],
      marketImpact: 'No dated publisher headlines available.',
      affectedSectors: [],
    };
  }

  const headlineText = headlines.join('\n');
  const hasTerm = (term: string) => new RegExp(`\\b${term}\\b`, 'i').test(headlineText);
  const extreme = ['war', 'invasion', 'nuclear', 'missile strike', 'declaration of war'].filter(hasTerm);
  const high = ['sanctions', 'military buildup', 'conflict escalation', 'embargo', 'coup'].filter(hasTerm);
  const medium = ['tensions', 'diplomatic crisis', 'protests', 'civil unrest', 'trade dispute'].filter(hasTerm);
  const regions = ['middle east', 'ukraine', 'russia', 'china', 'taiwan', 'iran', 'israel', 'gaza'].filter(hasTerm);
  const score = Math.min(100, 20 + extreme.length * 25 + high.length * 15 + medium.length * 8);
  const level = score >= 75 ? 'extreme' : score >= 50 ? 'high' : score >= 30 ? 'medium' : 'low';
  const impacts = {
    extreme: 'The sampled headlines matched many weighted geopolitical terms.',
    high: 'The sampled headlines matched elevated geopolitical risk terms.',
    medium: 'The sampled headlines matched some geopolitical risk terms.',
    low: 'The sampled headlines matched few or no geopolitical risk terms.',
  };

  const affectedSectors: string[] = [];
  if (regions.length > 0) {
    if (['oil', 'energy', 'crude'].some(hasTerm)) affectedSectors.push('Energy');
    if (['chip', 'semiconductor', 'tech'].some(hasTerm)) affectedSectors.push('Technology');
  }

  return {
    level,
    score,
    headlineCount: headlines.length,
    hotspots: [...extreme, ...high, ...regions].slice(0, 5),
    marketImpact: impacts[level],
    affectedSectors,
  };
}

/**
 * Get energy market data
 */
export async function fetchEnergyData(): Promise<EnergyData> {
  try {
    const commodities = await fetchCommodityPrices();
    const oil = commodities.find(c => c.symbol === 'CL=F');
    const gas = commodities.find(c => c.symbol === 'NG=F');
    
    return {
      oilPrice: oil?.price || 0,
      oilChange: oil?.changePercent || 0,
      gasPrice: gas?.price || 0,
      gasChange: gas?.changePercent || 0,
    };
  } catch {
    return {
      oilPrice: 0,
      oilChange: 0,
      gasPrice: 0,
      gasChange: 0,
    };
  }
}

/**
 * Get complete World Monitor summary for trading analysis
 */
export async function getWorldMonitorSummary(): Promise<WorldMonitorSummary> {
  const [commodities, globalIndices, energy, headlines] = await Promise.all([
    fetchCommodityPrices(),
    fetchGlobalIndices(),
    fetchEnergyData(),
    fetchBreakingNews(30),
  ]);
  const geopoliticalRisk = await calculateGeopoliticalRisk(headlines);
  const breakingNews = headlines.slice(0, 5);
  
  // Extract market movers from news
  const marketMovers = breakingNews
    .filter(n => 
      n.toLowerCase().includes('surge') ||
      n.toLowerCase().includes('plunge') ||
      n.toLowerCase().includes('rally') ||
      n.toLowerCase().includes('crash') ||
      n.toLowerCase().includes('record')
    )
    .slice(0, 3);
  
  return {
    timestamp: new Date().toISOString(),
    commodities,
    globalIndices,
    geopoliticalRisk,
    energy,
    breakingNews,
    marketMovers,
  };
}

/**
 * Get market context string for AI analysis
 */
export async function getMarketContextForAI(snapshot?: WorldMonitorSummary): Promise<string> {
  const summary = snapshot ?? await getWorldMonitorSummary();
  
  let context = `GLOBAL MARKET CONTEXT (${new Date().toUTCString()}):\n\n`;
  
  // Global Indices
  if (summary.globalIndices.length > 0) {
    context += `GLOBAL INDICES (Yahoo Finance, regular-session snapshots):\n`;
    for (const idx of summary.globalIndices) {
      const arrow = idx.changePercent >= 0 ? '▲' : '▼';
      context += `  ${idx.name} (${idx.region}): ${idx.price.toLocaleString()} ${arrow} ${Math.abs(idx.changePercent).toFixed(2)}% vs. prior close (as of ${idx.timestamp ?? 'unknown'})\n`;
    }
    context += '\n';
  }
  
  // Commodities
  if (summary.commodities.length > 0) {
    context += `COMMODITIES (Yahoo Finance, regular-session snapshots):\n`;
    for (const c of summary.commodities) {
      const arrow = c.changePercent >= 0 ? '▲' : '▼';
      context += `  ${c.name}: ${c.currency} ${c.price.toFixed(2)} ${arrow} ${Math.abs(c.changePercent).toFixed(2)}% vs. prior close (as of ${c.timestamp ?? 'unknown'})\n`;
    }
    context += '\n';
  }
  
  const risk = summary.geopoliticalRisk;
  context += 'GEOPOLITICAL ESTIMATE (Trading Desk headline keywords): ';
  context += risk.score === null
    ? 'Unavailable. No dated publisher headlines.\n\n'
    : `${risk.level.toUpperCase()} (${risk.score}/100, based on ${risk.headlineCount} headlines)\n\n`;
  if (risk.hotspots.length > 0) {
    context += `  Matched terms: ${risk.hotspots.join(', ')}\n\n`;
  }
  
  // Breaking News
  if (summary.breakingNews.length > 0) {
    context += `BREAKING NEWS:\n`;
    for (const news of summary.breakingNews.slice(0, 5)) {
      context += `  • ${news}\n`;
    }
  }
  
  return context;
}
