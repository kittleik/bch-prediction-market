/**
 * Market Detail Page
 * 
 * Displays detailed market view with order book and trading form.
 * Fetches market data from coordinator API and converts to UI types.
 * 
 * Handles both pending (awaiting activation) and active markets.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { getMarket, type StoredMarket } from '../src/services/coordinatorApi';
import { Market, OutcomeType } from '../types';
import MarketDetail from '../components/MarketDetail';
import { Loader2, AlertTriangle, ArrowLeft, Hourglass, Info } from 'lucide-react';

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

  return {
    id: stored.id,
    question: stored.question,
    category: 'Prediction', // Could be enhanced with actual category
    volume: 0, // Would need to track this
    endDate: endDate.toISOString(),
    probYes: 0.50, // Default 50/50 - would calculate from order book
    probNo: 0.50,
    liquidity: 0,
    description: `Prediction market: ${stored.question}`,
    tokenCategory: stored.yesCategoryTxid, // Use txid format (big-endian) to match wallet balance
    contractAddress: stored.contractAddress,
    // Resolution fields
    status: stored.status,
    outcome: stored.outcome,
  };
}

export default function MarketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  
  const [market, setMarket] = useState<Market | null>(null);
  const [storedMarket, setStoredMarket] = useState<StoredMarket | null>(null);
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
      relatedMarkets={[]}
      onNavigate={handleNavigate}
      onBack={handleBack}
      marketId={id}
      useLiveOrderBook={true}
      yesTokenCategory={storedMarket?.yesCategoryTxid}
      noTokenCategory={storedMarket?.noCategoryTxid}
    />
  );
}
