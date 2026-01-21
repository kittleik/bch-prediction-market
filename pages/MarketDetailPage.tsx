/**
 * Market Detail Page
 * 
 * Displays detailed market view with order book and trading form.
 * Fetches market data from coordinator API and converts to UI types.
 * 
 * Handles both pending (awaiting activation) and active markets.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { getMarket, listMarkets, type StoredMarket } from '../src/services/coordinatorApi';
import { Market, OutcomeType } from '../types';

/** Route state passed from card buttons */
interface TradeRouteState {
  initialMode?: 'buy' | 'sell';
  initialSide?: 'yes' | 'no';
  initialSubmarketId?: string;  // For resolved multi-outcome markets
}
import MarketDetail from '../components/MarketDetail';
import { Loader2, AlertTriangle, ArrowLeft, Hourglass, Info } from 'lucide-react';
import { extractOutcomeLabel } from '../src/utils/outcomeColors';

/**
 * Convert StoredMarket (coordinator API) to Market (UI components)
 */
function storedMarketToMarket(stored: StoredMarket): Market {
  // Calculate days until resolution based on minResolutionBlock
  // Assuming ~10 minute blocks on chipnet, rough estimate for display
  const blocksPerDay = 144; // 24 * 6 blocks per hour
  const currentBlock = 280000; // Approximate current block (would ideally fetch this)
  const daysUntil = Math.max(0, Math.ceil((stored.minResolutionBlock - currentBlock) / blocksPerDay));
  const endDate = new Date();
  endDate.setDate(endDate.getDate() + daysUntil);

  // Extract outcome label from question pattern "Does 'X' win?" → "X"
  const outcomeLabel = extractOutcomeLabel(stored.question);

  return {
    id: stored.id,
    question: stored.question,
    category: stored.category || 'Prediction',
    subCategory: stored.subcategory,
    volume: 0, // Would need to track this
    endDate: endDate.toISOString(),
    probYes: null, // Will be populated from order book
    probNo: null,
    liquidity: 0,
    description: stored.description || `Prediction market: ${stored.question}`,
    resolutionDate: stored.resolutionDate,
    resolutionCriteria: stored.resolutionCriteria,
    tokenCategory: stored.yesCategoryTxid, // Use txid format (big-endian) to match wallet balance
    yesCategoryTxid: stored.yesCategoryTxid,
    noCategoryTxid: stored.noCategoryTxid,
    contractAddress: stored.contractAddress,
    // Linked market group fields
    isPartOfGroup: stored.isPartOfGroup,
    groupId: stored.groupId,
    groupName: stored.groupName,
    totalOutcomes: stored.totalOutcomes,
    outcomeLabel,
    sortOrder: stored.linkedOutcomeIndex,
    // Resolution fields
    status: stored.status,
    outcome: stored.outcome,
    // MarketManager fields
    walletPublicKeyHash: stored.walletPublicKeyHash,
  };
}

export default function MarketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();

  // Read initial trade state from navigation (e.g., from card button clicks)
  const tradeState = location.state as TradeRouteState | null;

  const [market, setMarket] = useState<Market | null>(null);
  const [storedMarket, setStoredMarket] = useState<StoredMarket | null>(null);
  const [relatedMarkets, setRelatedMarkets] = useState<Market[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch market data
  const fetchMarket = useCallback(async () => {
    if (!id) {
      setError('No market ID provided');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const stored = await getMarket(id);
      setStoredMarket(stored);
      setMarket(storedMarketToMarket(stored));

      // If this market is part of a linked group, fetch sibling markets
      if (stored.groupId && stored.isPartOfGroup) {
        try {
          const allMarkets = await listMarkets();
          const siblings = allMarkets
            .filter(m => m.groupId === stored.groupId && m.id !== stored.id)
            .map(m => storedMarketToMarket(m))
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
          setRelatedMarkets(siblings);
        } catch (err) {
          console.error('[MarketDetailPage] Failed to load sibling markets:', err);
          // Non-fatal: continue without siblings
        }
      } else {
        setRelatedMarkets([]);
      }
    } catch (err: any) {
      console.error('[MarketDetailPage] Failed to load market:', err);
      setError(err.message || 'Failed to load market');
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchMarket();
  }, [fetchMarket]);

  // Handle navigation within related markets (if we had them)
  const handleNavigate = (marketId: string) => {
    navigate(`/market/${marketId}`);
  };

  // Handle back navigation
  const handleBack = () => {
    navigate('/playground');
  };

  // Loading state
  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center">
        <Loader2 className="text-bch-green animate-spin mb-4" size={48} />
        <p className="text-slate-400">Loading market...</p>
      </div>
    );
  }

  // Error state
  if (error || !market) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center">
        <AlertTriangle className="text-red-400 mb-4" size={48} />
        <h2 className="text-xl font-bold text-white mb-2">Failed to Load Market</h2>
        <p className="text-slate-400 mb-6">{error || 'Market not found'}</p>
        <button
          onClick={handleBack}
          className="flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg transition-colors"
        >
          <ArrowLeft size={16} />
          Back to Playground
        </button>
      </div>
    );
  }

  return (
    <MarketDetail
      market={market}
      relatedMarkets={relatedMarkets}
      onNavigate={handleNavigate}
      onBack={handleBack}
      marketId={id}
      useLiveOrderBook={true}
      yesTokenCategory={storedMarket?.yesCategoryTxid}
      noTokenCategory={storedMarket?.noCategoryTxid}
      initialMode={tradeState?.initialMode}
      initialSide={tradeState?.initialSide}
      initialSubmarketId={tradeState?.initialSubmarketId}
    />
  );
}
