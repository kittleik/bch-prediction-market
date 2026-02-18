
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Market, OutcomeType, MultiOutcomeChartPoint, OutcomeSeries, ChartTimeRange, CHART_RANGE_CONFIG } from '../types';
import PriceChart from './PriceChart';
import OrderBook from './OrderBook';
import TradeForm from './TradeForm';
import MarketTabs from './MarketTabs';
import MarketInfoModal from './MarketInfoModal';
import RedemptionPanel from './RedemptionPanel';
import StrandedOrdersPanel from './StrandedOrdersPanel';
import { getOrderBook, getMultiOutcomeHistory } from '../constants';
import { getMarketPriceHistory, PriceHistoryPoint } from '../src/services/orderBookApi';
import { ArrowLeft, ExternalLink, Star, Info, BarChart3, Tag, Layers, Calendar, Trophy, CheckCircle2 } from 'lucide-react';
import Button from './Button';
import { getOutcomeColor } from '../src/utils/outcomeColors';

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
  /** Initial trade mode from navigation (buy/sell) */
  initialMode?: 'buy' | 'sell';
  /** Initial trade side from navigation (yes/no) */
  initialSide?: 'yes' | 'no';
  /** Initial submarket ID for resolved multi-outcome markets */
  initialSubmarketId?: string;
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
  initialMode,
  initialSide,
  initialSubmarketId,
}) => {
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  // Lifted state for YES/NO selection to synchronize TradeForm and OrderBook
  // Initialize from navigation state if provided
  const [selectedSide, setSelectedSide] = useState<OutcomeType>(
    initialSide === 'no' ? OutcomeType.NO : OutcomeType.YES
  );

  // State for currently selected submarket (for trading in multi-outcome markets)
  // Initialize from navigation state if provided (e.g., from resolved market card clicks)
  const [selectedSubmarketId, setSelectedSubmarketId] = useState<string>(
    initialSubmarketId || market.id
  );

  // All markets with colors assigned (current + siblings, sorted by sortOrder)
  const allMarketsWithColors = useMemo(() => {
    const all = [market, ...relatedMarkets].sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
    );
    return all.map((m, idx) => ({
      ...m,
      color: m.color || getOutcomeColor(idx, m.outcomeLabel),
    }));
  }, [market, relatedMarkets]);

  // Get the currently selected submarket for trading
  const selectedSubmarket = useMemo(() => {
    return allMarketsWithColors.find((m) => m.id === selectedSubmarketId) || allMarketsWithColors[0];
  }, [allMarketsWithColors, selectedSubmarketId]);

  // Live chart data state
  const [liveChartData, setLiveChartData] = useState<{
    data: MultiOutcomeChartPoint[];
    series: OutcomeSeries[];
  } | null>(null);
  const [isLoadingChart, setIsLoadingChart] = useState(false);
  const [hasFetchedChart, setHasFetchedChart] = useState(false);

  // Chart time range selection (default to 1D for better resolution)
  const [chartRange, setChartRange] = useState<ChartTimeRange>('1D');

  // Get mock multi-outcome history data for demo mode only (no marketId)
  const chartHistory = getMultiOutcomeHistory(market.group || `group_${market.id}`);

  // Fetch live price history (multi-outcome aware)
  const fetchPriceHistory = useCallback(async () => {
    if (!marketId) return;

    const { bucketMinutes, limitBuckets } = CHART_RANGE_CONFIG[chartRange];

    setIsLoadingChart(true);
    try {
      const isMultiOutcome = allMarketsWithColors.length > 1 && market.isPartOfGroup;

      if (isMultiOutcome) {
        // Fetch price history for all markets in the group
        const histories = await Promise.all(
          allMarketsWithColors.map((m) =>
            getMarketPriceHistory(m.id, bucketMinutes, limitBuckets).catch(() => [] as PriceHistoryPoint[])
          )
        );

        // Check if we have any data at all
        const hasAnyData = histories.some((h) => h.length > 0);

        if (hasAnyData) {
          // Create series from all markets
          const series: OutcomeSeries[] = allMarketsWithColors.map((m) => ({
            id: m.id,
            label: m.outcomeLabel || m.question,
            color: m.color!,
          }));

          // Find earliest timestamp across ALL histories (to start chart from first trade)
          let earliestTs: number | null = null;

          histories.forEach((history) => {
            if (history.length > 0) {
              const firstTime = new Date(history[0].timestamp).getTime();
              if (earliestTs === null || firstTime < earliestTs) earliestTs = firstTime;
            }
          });

          // Generate ALL buckets at the selected interval (continuous for smooth hover)
          const bucketMs = bucketMinutes * 60 * 1000;
          const timestamps: string[] = [];

          if (earliestTs !== null) {
            // Align to bucket boundary
            const startBucket = earliestTs - (earliestTs % bucketMs);
            // Always extend chart to current time (not just last data point)
            const now = Date.now();
            const endBucket = now - (now % bucketMs);

            for (let ts = startBucket; ts <= endBucket; ts += bucketMs) {
              timestamps.push(new Date(ts).toISOString());
            }
          }

          // Build history lookup maps for O(1) access instead of O(n) find()
          const historyMaps = histories.map((history) => {
            const map = new Map<string, PriceHistoryPoint>();
            history.forEach((point) => map.set(point.timestamp, point));
            return map;
          });

          // Find first trade timestamp for each market
          // Lines will only start from their first trade (not arbitrary 50%)
          const firstTradeTimestamps: Record<string, string> = {};
          allMarketsWithColors.forEach((m, idx) => {
            const history = histories[idx];
            if (history.length > 0) {
              firstTradeTimestamps[m.id] = history[0].timestamp;
            }
          });

          // Track last known price for forward-filling (only after first trade)
          const lastPrices: Record<string, number> = {};

          const data: MultiOutcomeChartPoint[] = timestamps.map((timestamp) => {
            const date = new Date(timestamp);
            const dateStr = date.toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });

            const point: MultiOutcomeChartPoint = { date: dateStr };

            // Add each market's YES price at this timestamp
            // Only include data from first trade onwards (no line before market is active)
            allMarketsWithColors.forEach((m, idx) => {
              const historyMap = historyMaps[idx];
              const firstTradeTs = firstTradeTimestamps[m.id];

              // Skip if no trades yet OR if this timestamp is before first trade
              if (!firstTradeTs || timestamp < firstTradeTs) {
                // Don't add any value - line won't render for this point
                return;
              }

              const matchingPoint = historyMap.get(timestamp);
              if (matchingPoint) {
                point[m.id] = matchingPoint.yesPrice;
                lastPrices[m.id] = matchingPoint.yesPrice;
              } else {
                // Forward-fill from last known price (after first trade)
                point[m.id] = lastPrices[m.id];
              }
            });

            return point;
          });

          setLiveChartData({ data, series });
        } else {
          setLiveChartData(null);
        }
      } else {
        // Single market - generate continuous buckets like multi-outcome
        const history = await getMarketPriceHistory(marketId, bucketMinutes, limitBuckets);

        if (history.length > 0) {
          const series: OutcomeSeries[] = [
            { id: 'yes', label: market.outcomeLabel || 'YES', color: market.color || '#10B981' },
            { id: 'no', label: 'NO', color: '#EF4444' },
          ];

          // Find earliest timestamp from history
          const earliestTs = new Date(history[0].timestamp).getTime();

          // Generate continuous buckets from first trade to now
          const bucketMs = bucketMinutes * 60 * 1000;
          const now = Date.now();
          const startBucket = earliestTs - (earliestTs % bucketMs);
          const endBucket = now - (now % bucketMs);

          // Build lookup map for O(1) access
          const historyMap = new Map<string, PriceHistoryPoint>();
          history.forEach((point) => historyMap.set(point.timestamp, point));

          // Track last prices for forward-filling
          let lastYes = history[0].yesPrice;
          let lastNo = history[0].noPrice;

          const data: MultiOutcomeChartPoint[] = [];
          for (let ts = startBucket; ts <= endBucket; ts += bucketMs) {
            const timestamp = new Date(ts).toISOString();
            const dateStr = new Date(ts).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            });

            const point = historyMap.get(timestamp);
            if (point) {
              lastYes = point.yesPrice;
              lastNo = point.noPrice;
            }

            data.push({ date: dateStr, yes: lastYes, no: lastNo });
          }

          setLiveChartData({ data, series });
        } else {
          setLiveChartData(null);
        }
      }
    } catch (err) {
      console.error('[MarketDetail] Failed to fetch price history:', err);
    } finally {
      setIsLoadingChart(false);
      setHasFetchedChart(true);
    }
  }, [marketId, market, allMarketsWithColors, chartRange]);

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

  // Reset selected submarket when navigating to a different market
  useEffect(() => {
    setSelectedSubmarketId(market.id);
  }, [market.id]);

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
              <div className="flex items-center gap-3 mb-2 flex-wrap">
                <h1 className="text-2xl font-bold text-white leading-tight">
                  {market.groupTitle || market.groupName || market.question}
                </h1>

                {/* Resolved Status Badge (inline with title) */}
                {market.status === 'resolved' && (() => {
                  // For multi-outcome markets, find the winning outcome
                  const allMarkets = [market, ...relatedMarkets];
                  const winningMarket = allMarkets.find(m => m.outcome === 'yes');
                  const isMultiOutcome = allMarkets.length > 1 && market.isPartOfGroup;

                  // Get winning label
                  const winnerLabel = winningMarket?.outcomeLabel ||
                    winningMarket?.question.match(/Does ["'](.+?)["'] win/i)?.[1] ||
                    (market.outcome === 'yes' ? 'YES' : 'NO');

                  return (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-900/40 border border-emerald-700/50 rounded-lg text-emerald-400 text-sm font-medium whitespace-nowrap">
                      <Trophy size={14} />
                      {isMultiOutcome ? `${winnerLabel} Wins` : (market.outcome === 'yes' ? 'YES' : 'NO')}
                    </span>
                  );
                })()}
              </div>

              <div className="flex items-center flex-wrap gap-x-4 gap-y-2 text-sm text-slate-400">
                {/* Category Badge */}
                {market.category && (
                  <span className="flex items-center gap-1.5 px-2 py-0.5 bg-purple-900/30 text-purple-400 rounded border border-purple-800/50">
                    <Tag size={12} />
                    {market.category}
                    {market.subCategory && ` › ${market.subCategory}`}
                  </span>
                )}

                {/* Group Indicator */}
                {market.isPartOfGroup && market.totalOutcomes && (
                  <span className="flex items-center gap-1.5 px-2 py-0.5 bg-blue-900/30 text-blue-400 rounded border border-blue-800/50">
                    <Layers size={12} />
                    {market.totalOutcomes} outcomes
                  </span>
                )}

                {/* Resolution Date */}
                {market.resolutionDate && (
                  <span className="flex items-center gap-1.5">
                    <Calendar size={12} />
                    Resolves {new Date(market.resolutionDate).toLocaleDateString()}
                  </span>
                )}

                {/* End Date */}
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
            {market.contractAddress && (
              <a
                href={`https://chipnet.chaingraph.cash/address/${market.contractAddress}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button variant="outline" size="sm" className="gap-2">
                  <ExternalLink size={14} /> Explorer
                </Button>
              </a>
            )}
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
              selectedRange={chartRange}
              onRangeChange={setChartRange}
              isLoading={isLoadingChart}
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
          
          {/* Tabs Section - shows aggregated data across all submarkets */}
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
                relatedMarkets={relatedMarkets}
                yesTokenCategory={yesTokenCategory}
                noTokenCategory={noTokenCategory}
              />
              <StrandedOrdersPanel
                market={market}
                relatedMarkets={relatedMarkets}
                liveMarketId={marketId}
                yesTokenCategory={yesTokenCategory}
                noTokenCategory={noTokenCategory}
              />
            </>
          ) : (
            <>
              <div className="h-auto">
                <TradeForm
                  market={selectedSubmarket}
                  relatedMarkets={allMarketsWithColors.filter((m) => m.id !== selectedSubmarket.id)}
                  onNavigate={(id) => setSelectedSubmarketId(id)}
                  onOpenInfo={() => setIsInfoModalOpen(true)}
                  selectedSide={selectedSide}
                  onSideChange={setSelectedSide}
                  marketId={selectedSubmarket.id}
                  yesTokenCategory={selectedSubmarket.yesCategoryTxid || yesTokenCategory}
                  noTokenCategory={selectedSubmarket.noCategoryTxid || noTokenCategory}
                  initialMode={initialMode}
                />
              </div>
              <div className="h-[450px]">
                <OrderBook
                  bids={useLiveOrderBook ? undefined : getOrderBook(selectedSubmarket.id, selectedSide).bids}
                  asks={useLiveOrderBook ? undefined : getOrderBook(selectedSubmarket.id, selectedSide).asks}
                  market={selectedSubmarket}
                  selectedSide={selectedSide}
                  marketId={selectedSubmarket.id}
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
