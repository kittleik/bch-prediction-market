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
import { getMarketPrice, getMarketVolume, type MarketPrice, type MarketVolume } from '../services/orderBookApi';

interface UseMarketsResult {
  markets: Market[];
  groupedMarkets: Record<string, Market[]>;
  /** Raw StoredMarket[] from the coordinator API */
  storedMarkets: StoredMarket[];
  /** Price data keyed by market ID */
  marketPrices: Map<string, MarketPrice>;
  /** Volume data keyed by market ID */
  marketVolumes: Map<string, MarketVolume>;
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
  const [storedMarkets, setStoredMarkets] = useState<StoredMarket[]>([]);
  const [marketPrices, setMarketPrices] = useState<Map<string, MarketPrice>>(new Map());
  const [marketVolumes, setMarketVolumes] = useState<Map<string, MarketVolume>>(new Map());
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchMarkets = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      // Fetch stored markets from coordinator
      const fetchedStoredMarkets = await listMarkets();

      // Fetch price/volume data for each market in parallel
      const priceTransformData = new Map<
        string,
        { probYes: number | null; probNo: number | null; volume?: number; liquidity?: number }
      >();
      const prices = new Map<string, MarketPrice>();
      const volumes = new Map<string, MarketVolume>();

      await Promise.all(
        fetchedStoredMarkets.map(async (market: StoredMarket) => {
          try {
            const [price, volume] = await Promise.all([
              getMarketPrice(market.id).catch(() => null),
              getMarketVolume(market.id).catch(() => null),
            ]);

            if (price) {
              prices.set(market.id, price);
              priceTransformData.set(market.id, {
                probYes: price.yesPrice,
                probNo: price.noPrice,
                volume: volume?.totalVolume ?? 0,
                liquidity: 0,
              });
            }
            if (volume) {
              volumes.set(market.id, volume);
            }
          } catch {
            // Silently ignore price fetch errors
          }
        }),
      );

      // Transform to frontend Market type (for backward compatibility)
      const transformedMarkets = transformStoredMarketsToMarkets(fetchedStoredMarkets, priceTransformData);

      setStoredMarkets(fetchedStoredMarkets);
      setMarketPrices(prices);
      setMarketVolumes(volumes);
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
    storedMarkets,
    marketPrices,
    marketVolumes,
    isLoading,
    error,
    refresh: fetchMarkets,
  };
}
