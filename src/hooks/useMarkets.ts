/**
 * useMarkets Hook
 *
 * Fetches live markets from the coordinator API and transforms them
 * to the frontend Market type. Handles grouping of linked markets.
 */

import { useState, useEffect, useCallback } from 'react';
import type { Market } from '../../types';
import {
  listMarkets,
  transformStoredMarketsToMarkets,
  type StoredMarket,
} from '../services/coordinatorApi';
import { getMarketPrice, getMarketVolume } from '../services/orderBookApi';

interface UseMarketsResult {
  markets: Market[];
  groupedMarkets: Record<string, Market[]>;
  isLoading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Hook to fetch and manage live markets
 *
 * @param autoFetch - Whether to fetch markets on mount (default: true)
 */
export function useMarkets(autoFetch = true): UseMarketsResult {
  const [markets, setMarkets] = useState<Market[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMarkets = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      // Fetch stored markets from coordinator
      const storedMarkets = await listMarkets();
      // Debug: Find linked markets (those with "Does X win?" pattern indicating multi-outcome)
      const linkedMarkets = storedMarkets.filter(m => m.question.includes('Does "'));
      console.log(`[useMarkets] Found ${linkedMarkets.length} linked markets out of ${storedMarkets.length} total`);
      if (linkedMarkets.length > 0) {
        console.log('[useMarkets] Sample linked market RAW:', JSON.stringify(linkedMarkets[0], null, 2));
      }

      // Fetch price/volume data for each market in parallel
      const priceData = new Map<
        string,
        { probYes: number | null; probNo: number | null; volume?: number; liquidity?: number }
      >();

      await Promise.all(
        storedMarkets.map(async (market: StoredMarket) => {
          try {
            const [price, volume] = await Promise.all([
              getMarketPrice(market.id).catch(() => null),
              getMarketVolume(market.id).catch(() => null),
            ]);

            if (price) {
              // Preserve null for markets without trades (don't default to 0.5)
              priceData.set(market.id, {
                probYes: price.yesPrice,
                probNo: price.noPrice,
                volume: volume?.totalVolume ?? 0,
                liquidity: 0, // Could be calculated from order book depth
              });
            }
          } catch {
            // Silently ignore price fetch errors
          }
        }),
      );

      // Transform to frontend Market type
      const transformedMarkets = transformStoredMarketsToMarkets(storedMarkets, priceData);
      console.log('[useMarkets] Transformed markets:', transformedMarkets.map(m => ({ id: m.id.slice(0,8), groupId: m.groupId, groupName: m.groupName })));
      setMarkets(transformedMarkets);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to fetch markets';
      setError(message);
      console.error('Failed to fetch markets:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Auto-fetch on mount
  useEffect(() => {
    if (autoFetch) {
      fetchMarkets();
    }
  }, [autoFetch, fetchMarkets]);

  // Group markets by groupId
  const groupedMarkets = markets.reduce(
    (acc, market) => {
      const key = market.groupId || market.group || market.id;
      if (!acc[key]) {
        acc[key] = [];
      }
      acc[key].push(market);
      return acc;
    },
    {} as Record<string, Market[]>,
  );

  return {
    markets,
    groupedMarkets,
    isLoading,
    error,
    refresh: fetchMarkets,
  };
}
