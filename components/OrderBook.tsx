
import React, { useState, useEffect } from 'react';
import { OrderBookEntry, Market, OutcomeType } from '../types';
import { getOrderBook as fetchOrderBook, getMarketVolume } from '../src/services/orderBookApi';
import { BarChart3, ClipboardList } from 'lucide-react';

interface OrderBookProps {
  bids?: OrderBookEntry[];
  asks?: OrderBookEntry[];
  market: Market;
  selectedSide?: OutcomeType;
  /** Market ID for live data fetching */
  marketId?: string;
  /** Enable live data fetching from API */
  useLiveData?: boolean;
}

const OrderRow: React.FC<{ entry: OrderBookEntry; type: 'bid' | 'ask'; label?: string }> = ({ entry, type, label }) => {
  const textColor = type === 'bid' ? 'text-emerald-400' : 'text-rose-400';
  
  // Calculate total value (price × shares) in MUSD
  const totalValue = entry.price * entry.amount;
  
  // Calculate relative width for the depth bar (based on total value, max ~1000 MUSD)
  const widthPercent = Math.min((totalValue / 1000) * 100, 100);

  // Label styling logic
  // User request: reduce font size a tad (text-[9px])
  let labelClass = "text-[9px] font-normal uppercase tracking-wide ";
  if (label === 'BID') {
    labelClass += "bg-emerald-500 text-white rounded-full px-2 py-0.5";
  } else if (label === 'ASK') {
    labelClass += "bg-rose-500 text-white rounded-full px-2 py-0.5";
  } else {
    labelClass += "text-slate-500";
  }

  return (
    <div className="relative grid grid-cols-3 items-center py-1 px-3 text-xs font-mono hover:bg-slate-700/50 cursor-pointer group">
      {/* Depth visualizer background */}
      <div 
        className={`absolute top-0 bottom-0 opacity-10 transition-all group-hover:opacity-20 ${type === 'bid' ? 'right-0 bg-emerald-500' : 'right-0 bg-rose-500'}`} 
        style={{ width: `${widthPercent}%` }}
      />
      
      <div className="relative z-10 flex items-center gap-2 text-left">
        <span className={textColor}>${entry.price.toFixed(2)}</span>
        {label && (
          <span className={labelClass}>
            {label}
          </span>
        )}
      </div>
      <span className="relative z-10 text-slate-300 text-center">{entry.amount.toLocaleString()}</span>
      <span className="relative z-10 text-slate-500 text-right">${totalValue.toFixed(2)}</span>
    </div>
  );
};

const OrderBook: React.FC<OrderBookProps> = ({ 
  bids: propBids = [], 
  asks: propAsks = [], 
  market, 
  selectedSide = OutcomeType.YES,
  marketId,
  useLiveData = false,
}) => {
  // Live data state
  const [liveBids, setLiveBids] = useState<OrderBookEntry[]>([]);
  const [liveAsks, setLiveAsks] = useState<OrderBookEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [tradeCount, setTradeCount] = useState<number>(0);

  // Fetch trade count once on mount
  useEffect(() => {
    if (!useLiveData || !marketId) return;

    const fetchTradeCount = async () => {
      try {
        const volume = await getMarketVolume(marketId);
        setTradeCount(volume.tradeCount);
      } catch {
        // Ignore errors, default to 0
      }
    };

    fetchTradeCount();
  }, [useLiveData, marketId]);

  // Fetch live order book data
  useEffect(() => {
    if (!useLiveData || !marketId) return;

    const fetchData = async () => {
      try {
        setIsLoading(true);
        const tokenType = selectedSide === OutcomeType.YES ? 'YES' : 'NO';
        const data = await fetchOrderBook(marketId, tokenType);
        
        // Convert API response to OrderBookEntry format
        // Price is in sats (100000000 = $1.00), quantity is in smallest token units (100000 = 1 token)
        const convertedBids: OrderBookEntry[] = (data.bids || []).map((level: any) => {
          const price = parseFloat(level.price) / 100000000; // Convert from sats to MUSD
          const amount = parseFloat(level.quantity) / 100000; // Convert from smallest unit to tokens
          return {
            price,
            amount,
            total: price * amount, // Total value in MUSD
          };
        });

        const convertedAsks: OrderBookEntry[] = (data.asks || []).map((level: any) => {
          const price = parseFloat(level.price) / 100000000;
          const amount = parseFloat(level.quantity) / 100000;
          return {
            price,
            amount,
            total: price * amount,
          };
        });
        
        setLiveBids(convertedBids);
        setLiveAsks(convertedAsks);
      } catch (error) {
        console.error('[OrderBook] Failed to fetch live data:', error);
      } finally {
        setIsLoading(false);
      }
    };
    
    fetchData();
    // Refresh every 5 seconds
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, [useLiveData, marketId, selectedSide]);

  const outcomeName = market.outcomeLabel || market.question;
  const isDraw = outcomeName === 'Draw' || outcomeName.includes('Draw');
  // Only add "Win" suffix for multi-outcome markets with an outcomeLabel (e.g., "Lakers Win")
  // Skip for single-market bets that use the question directly (e.g., "Will LeBron score 30+?")
  const suffix = (market.outcomeLabel && !isDraw) ? ' Win' : '';
  
  // Use live data if enabled, otherwise use props
  const safeBids = useLiveData ? liveBids : (propBids || []);
  const safeAsks = useLiveData ? liveAsks : (propAsks || []);
  
  // Check if order book is empty
  const isEmpty = safeBids.length === 0 && safeAsks.length === 0;
  
  // Calculate spread: best ask (lowest) - best bid (highest)
  // asks are sorted high to low, so best ask is last; bids are sorted high to low, so best bid is first
  const bestAsk = safeAsks.length > 0 ? safeAsks[safeAsks.length - 1].price : 0;
  const bestBid = safeBids.length > 0 ? safeBids[0].price : 0;
  const spread = bestAsk > 0 && bestBid > 0 ? (bestAsk - bestBid).toFixed(2) : '—';
  
  // Determine color (use market color or fallback to slate-200 if not defined)
  let labelColor = market.color;
  if (!labelColor) {
      if (isDraw) {
        labelColor = '#64748b'; // Slate Gray
      } else if (market.sortOrder === 1) {
        labelColor = '#3B82F6'; // Blue
      } else if (market.sortOrder === 2) {
        labelColor = '#F59E0B'; // Orange
      } else if (market.sortOrder === 3) {
        labelColor = '#F59E0B'; // Orange fallback
      } else {
        labelColor = '#e2e8f0'; 
      }
  }
  
  const sideColorClass = selectedSide === OutcomeType.YES ? 'text-market-yes' : 'text-market-no';

  return (
    <div className="bg-market-card border border-slate-700 rounded-xl overflow-hidden h-full flex flex-col shadow-sm">
      <div 
        className="p-3 border-b-2 bg-slate-800/50 transition-colors"
        style={{ borderColor: labelColor }}
      >
        <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2 justify-center">
          <span className="text-white">
            {outcomeName}{suffix}
          </span>
          <span className="text-slate-500">:</span>
          <span className={sideColorClass}>{selectedSide}</span>
        </h3>
      </div>
      
      <div className="grid grid-cols-3 px-3 py-2 text-[10px] text-slate-500 font-bold uppercase tracking-wide border-b border-slate-700/50 bg-slate-800/20">
        <span className="text-left">Price</span>
        <span className="text-center">Shares</span>
        <span className="text-right">Total</span>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-hide flex flex-col bg-slate-900/20 relative">
        {isEmpty ? (
          /* Empty State - different message based on trade history */
          <div className="flex-1 flex flex-col items-center justify-center py-8 px-4">
            <div className="text-slate-500 text-center">
              <div className="mb-3">
                {tradeCount > 0 ? (
                  <ClipboardList size={32} className="text-slate-600 mx-auto" />
                ) : (
                  <BarChart3 size={32} className="text-slate-600 mx-auto" />
                )}
              </div>
              <p className="font-medium text-slate-400">
                {tradeCount > 0 ? 'No active orders' : 'No orders yet'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {tradeCount > 0
                  ? 'Place a limit order to get started'
                  : 'Be the first to place a limit order!'}
              </p>
            </div>
          </div>
        ) : (
          <>
        {/* Asks (Sells) - Render standard top-down (High -> Low) so lowest is at bottom */}
        <div className="flex flex-col justify-end pb-0.5">
              {safeAsks.length > 0 ? (
                safeAsks.map((ask, i) => (
            <OrderRow 
              key={`ask-${i}`} 
              entry={ask} 
              type="ask" 
                    label={i === safeAsks.length - 1 ? 'ASK' : undefined}
            />
                ))
              ) : (
                /* No Asks Empty State */
                <div className="py-2 px-3 text-center">
                  <p className="text-xs text-slate-500 italic">No sellers yet</p>
                </div>
              )}
        </div>
        
        {/* Middle Spread */}
        <div className="w-full py-1 text-center text-[10px] text-slate-500 bg-slate-800/50 border-y border-slate-700/50 font-mono my-0.5">
               Spread: {spread === '—' ? spread : `$${spread}`}
        </div>

        {/* Bids (Buys) - Render standard top-down (High -> Low) so highest is at top */}
        <div className="pt-0.5">
              {safeBids.length > 0 ? (
                safeBids.map((bid, i) => (
            <OrderRow 
              key={`bid-${i}`} 
              entry={bid} 
              type="bid" 
              label={i === 0 ? 'BID' : undefined}
            />
                ))
              ) : (
                /* No Bids Empty State */
                <div className="py-2 px-3 text-center">
                  <p className="text-xs text-slate-500 italic">No buyers yet</p>
                </div>
              )}
        </div>
          </>
        )}
      </div>
    </div>
  );
};

export default OrderBook;
