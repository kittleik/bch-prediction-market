
import React, { useState, useEffect, useCallback } from 'react';
import { Market, OutcomeType, MultiOutcomeChartPoint, OutcomeSeries } from '../types';
import PriceChart from './PriceChart';
import OrderBook from './OrderBook';
import TradeForm from './TradeForm';
import MarketTabs from './MarketTabs';
import MarketInfoModal from './MarketInfoModal';
import RedemptionPanel from './RedemptionPanel';
import StrandedOrdersPanel from './StrandedOrdersPanel';
import { getOrderBook, getMultiOutcomeHistory } from '../constants';
import { getMarketPriceHistory, PriceHistoryPoint } from '../src/services/orderBookApi';
import { ArrowLeft, Share2, Star, Info, BarChart3 } from 'lucide-react';
import Button from './Button';

interface MarketDetailProps {
  market: Market;
  relatedMarkets?: Market[]; // Siblings in the same group
  onNavigate: (id: string) => void;
  onBack: () => void;
  /** Market ID for live order book (optional, uses market.id if not specified) */
  marketId?: string;
  /** Enable live order book data from API */
  useLiveOrderBook?: boolean;
  /** YES token category (txid format) for checking holdings */
  yesTokenCategory?: string;
  /** NO token category (txid format) for checking holdings */
  noTokenCategory?: string;
}

/**
 * Transform API price history to chart format
 */
function transformPriceHistory(
  history: PriceHistoryPoint[],
  market: Market,
): { data: MultiOutcomeChartPoint[]; series: OutcomeSeries[] } {
  // Default YES/NO series for single markets
  const series: OutcomeSeries[] = [
    { id: 'yes', label: market.outcomeLabel || 'YES', color: market.color || '#10B981' },
    { id: 'no', label: 'NO', color: '#EF4444' },
  ];

  const data: MultiOutcomeChartPoint[] = history.map((point) => {
    // Format timestamp to readable date
    const date = new Date(point.timestamp);
    const dateStr = date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    return {
      date: dateStr,
      yes: point.yesPrice,
      no: point.noPrice,
    };
  });

  return { data, series };
}

const MarketDetail: React.FC<MarketDetailProps> = ({
  market,
  relatedMarkets = [],
  onNavigate,
  onBack,
  marketId,
  useLiveOrderBook = false,
  yesTokenCategory,
  noTokenCategory,
}) => {
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  // Lifted state for YES/NO selection to synchronize TradeForm and OrderBook
  const [selectedSide, setSelectedSide] = useState<OutcomeType>(OutcomeType.YES);

  // Live chart data state
  const [liveChartData, setLiveChartData] = useState<{
    data: MultiOutcomeChartPoint[];
    series: OutcomeSeries[];
  } | null>(null);
  const [isLoadingChart, setIsLoadingChart] = useState(false);
  const [hasFetchedChart, setHasFetchedChart] = useState(false);

  // Get mock multi-outcome history data for demo mode only (no marketId)
  const chartHistory = getMultiOutcomeHistory(market.group || `group_${market.id}`);

  // Fetch live price history
  const fetchPriceHistory = useCallback(async () => {
    if (!marketId) return;

    setIsLoadingChart(true);
    try {
      const history = await getMarketPriceHistory(marketId, 60, 168);

      if (history.length > 0) {
        const transformed = transformPriceHistory(history, market);
        setLiveChartData(transformed);
      } else {
        // Explicitly set to null when no data (vs undefined for not fetched)
        setLiveChartData(null);
      }
    } catch (err) {
      console.error('[MarketDetail] Failed to fetch price history:', err);
    } finally {
      setIsLoadingChart(false);
      setHasFetchedChart(true);
    }
  }, [marketId, market]);

  // Fetch price history on mount and when marketId changes
  useEffect(() => {
    // Reset fetch state when marketId changes
    setHasFetchedChart(false);
    setLiveChartData(null);
    fetchPriceHistory();

    // Refresh every 60 seconds
    const interval = setInterval(fetchPriceHistory, 60000);
    return () => clearInterval(interval);
  }, [fetchPriceHistory]);

  // Determine what to show:
  // - If no marketId (demo mode): use mock data
  // - If marketId but no data yet: show empty state
  // - If marketId with data: show live data
  const isLiveMarket = !!marketId;
  const hasNoTradeData = isLiveMarket && hasFetchedChart && !liveChartData;
  const chartData = isLiveMarket ? liveChartData : chartHistory;

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 animate-in fade-in duration-500">
      <MarketInfoModal 
        isOpen={isInfoModalOpen} 
        onClose={() => setIsInfoModalOpen(false)} 
        market={market}
        relatedMarkets={relatedMarkets}
      />

      {/* Header */}
      <div className="mb-6">
        <button 
          onClick={onBack}
          className="flex items-center gap-1 text-slate-400 hover:text-white mb-4 text-sm font-medium transition-colors"
        >
          <ArrowLeft size={16} /> Back to Markets
        </button>
        
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="flex items-start gap-4">
            <div>
              {/* Show group title if part of a group, otherwise show the question */}
              <h1 className="text-2xl font-bold text-white mb-2 leading-tight">
                {market.groupTitle || market.question}
              </h1>
              
              <div className="flex items-center gap-4 text-sm text-slate-400">
                <span className="px-2 py-0.5 bg-slate-800 rounded border border-slate-700">
                  {market.category}
                </span>
                <span>Ends {new Date(market.endDate).toLocaleDateString()}</span>
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <Button 
              variant="outline" 
              size="sm" 
              className="gap-2"
              onClick={() => setIsInfoModalOpen(true)}
            >
              <Info size={14} /> Market Info
            </Button>
            <Button variant="outline" size="sm" className="gap-2">
              <Star size={14} /> Watch
            </Button>
            <Button variant="outline" size="sm" className="gap-2">
              <Share2 size={14} /> Share
            </Button>
          </div>
        </div>
      </div>

      {/* Layout Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Chart & Info (8/12) */}
        <div className="lg:col-span-8 space-y-6">
          {/* Show chart if we have data */}
          {chartData && (
            <PriceChart
              data={chartData.data}
              series={chartData.series}
            />
          )}

          {/* Show empty state for live market with no trades */}
          {hasNoTradeData && (
            <div className="w-full h-[300px] bg-market-card rounded-xl border border-slate-700 p-4 flex flex-col items-center justify-center">
              <BarChart3 size={48} className="text-slate-600 mb-4" />
              <h3 className="text-slate-300 text-lg font-medium mb-2">No Price History Yet</h3>
              <p className="text-slate-500 text-sm text-center max-w-md">
                Price history will appear here once trades are executed on this market.
              </p>
            </div>
          )}

          {/* Show loading state */}
          {isLiveMarket && isLoadingChart && !hasFetchedChart && (
            <div className="w-full h-[300px] bg-market-card rounded-xl border border-slate-700 p-4 flex items-center justify-center">
              <div className="text-slate-500 text-sm">Loading price history...</div>
            </div>
          )}
          
          {/* Tabs Section */}
          <MarketTabs
            market={market}
            relatedMarkets={relatedMarkets}
            liveMarketId={marketId}
            yesTokenCategory={yesTokenCategory}
            noTokenCategory={noTokenCategory}
          />
        </div>

        {/* Right Column: Trading & OrderBook OR Redemption (4/12) */}
        <div className="lg:col-span-4 space-y-6">
          {/* Show RedemptionPanel for resolved markets, TradeForm + OrderBook otherwise */}
          {market.status === 'resolved' || market.outcome ? (
            <>
              <RedemptionPanel
                market={market}
                yesTokenCategory={yesTokenCategory}
                noTokenCategory={noTokenCategory}
              />
              <StrandedOrdersPanel
                market={market}
                liveMarketId={marketId}
                yesTokenCategory={yesTokenCategory}
                noTokenCategory={noTokenCategory}
              />
            </>
          ) : (
            <>
              <div className="h-auto">
                <TradeForm
                  market={market}
                  relatedMarkets={relatedMarkets}
                  onNavigate={onNavigate}
                  onOpenInfo={() => setIsInfoModalOpen(true)}
                  selectedSide={selectedSide}
                  onSideChange={setSelectedSide}
                  marketId={marketId}
                  yesTokenCategory={yesTokenCategory}
                  noTokenCategory={noTokenCategory}
                />
              </div>
              <div className="h-[450px]">
                <OrderBook
                  bids={useLiveOrderBook ? undefined : getOrderBook(market.id, selectedSide).bids}
                  asks={useLiveOrderBook ? undefined : getOrderBook(market.id, selectedSide).asks}
                  market={market}
                  selectedSide={selectedSide}
                  marketId={marketId}
                  useLiveData={useLiveOrderBook}
                />
              </div>
            </>
          )}
        </div>

      </div>
    </div>
  );
};

export default MarketDetail;
