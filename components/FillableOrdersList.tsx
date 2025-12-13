/**
 * FillableOrdersList - Displays covenant-locked orders that can be filled
 * 
 * Shows a list of orders where funds are locked in smart contracts,
 * allowing users to fill them trustlessly.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Lock, ShoppingCart, Info, AlertCircle } from 'lucide-react';
import { getFillableOrders, FillableOrder } from '../src/services/orderBookApi';
import OrderFillButton from './OrderFillButton';

// =============================================================================
// Types
// =============================================================================

interface FillableOrdersListProps {
  marketId: string;
  tokenType?: 'YES' | 'NO';
  /** Called when an order is successfully filled */
  onFillSuccess?: () => void;
  /** Show compact view */
  compact?: boolean;
}

// =============================================================================
// Helper Functions
// =============================================================================

const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;

function formatTokens(rawAmount: string): string {
  const tokens = Number(BigInt(rawAmount)) / Number(TOKEN_SCALE);
  return tokens.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatPrice(rawPrice: string): string {
  const price = Number(BigInt(rawPrice)) / Number(PRICE_SCALE);
  return `$${price.toFixed(2)}`;
}

function truncateAddress(address: string): string {
  if (address.length <= 20) return address;
  return `${address.slice(0, 10)}...${address.slice(-8)}`;
}

// =============================================================================
// Component
// =============================================================================

const FillableOrdersList: React.FC<FillableOrdersListProps> = ({
  marketId,
  tokenType,
  onFillSuccess,
  compact = false,
}) => {
  const [orders, setOrders] = useState<FillableOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  
  const fetchOrders = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    
    try {
      const response = await getFillableOrders(marketId, tokenType);
      setOrders(response.fillableOrders);
      setLastRefresh(new Date());
    } catch (err: any) {
      console.error('[FillableOrdersList] Failed to fetch:', err);
      setError(err.message || 'Failed to load orders');
    } finally {
      setIsLoading(false);
    }
  }, [marketId, tokenType]);
  
  // Initial fetch
  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);
  
  // Auto-refresh every 30 seconds
  useEffect(() => {
    const interval = setInterval(fetchOrders, 30000);
    return () => clearInterval(interval);
  }, [fetchOrders]);
  
  const handleFillSuccess = useCallback((txid: string) => {
    console.log('[FillableOrdersList] Fill success:', txid);
    // Refresh the list
    fetchOrders();
    onFillSuccess?.();
  }, [fetchOrders, onFillSuccess]);
  
  // Separate buy and sell orders
  const buyOrders = orders.filter(o => o.covenantType === 'buy');
  const sellOrders = orders.filter(o => o.covenantType === 'sell');
  
  if (compact) {
    return (
      <div className="bg-slate-800/50 rounded-lg p-3">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <Lock size={14} className="text-emerald-400" />
            <span className="text-xs font-medium text-slate-300">
              Fillable Orders
            </span>
          </div>
          <button 
            onClick={fetchOrders}
            className="text-slate-400 hover:text-white p-1 rounded transition-colors"
            disabled={isLoading}
          >
            <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
        
        {error ? (
          <p className="text-xs text-slate-500">{error}</p>
        ) : orders.length === 0 ? (
          <p className="text-xs text-slate-500">No covenant orders available</p>
        ) : (
          <div className="text-xs text-slate-400">
            <span className="text-emerald-400">{buyOrders.length}</span> buys, 
            <span className="text-rose-400 ml-1">{sellOrders.length}</span> sells
          </div>
        )}
      </div>
    );
  }
  
  return (
    <div className="bg-market-card border border-slate-700 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between p-3 border-b border-slate-700 bg-slate-800/50">
        <div className="flex items-center gap-2">
          <Lock size={16} className="text-emerald-400" />
          <h3 className="text-sm font-bold text-white">
            Covenant Orders
          </h3>
          {tokenType && (
            <span className={`text-xs px-2 py-0.5 rounded ${
              tokenType === 'YES' 
                ? 'bg-market-yes/20 text-market-yes' 
                : 'bg-market-no/20 text-market-no'
            }`}>
              {tokenType}
            </span>
          )}
        </div>
        <button 
          onClick={fetchOrders}
          className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-700 transition-colors"
          disabled={isLoading}
          title="Refresh"
        >
          <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
        </button>
      </div>
      
      {/* Info Banner */}
      <div className="bg-emerald-500/10 border-b border-emerald-500/20 px-3 py-2">
        <div className="flex items-start gap-2">
          <Info size={12} className="text-emerald-400 mt-0.5 flex-shrink-0" />
          <p className="text-[10px] text-emerald-300/80">
            These orders have funds locked in smart contracts. 
            Fill them trustlessly by providing the counterparty.
          </p>
        </div>
      </div>
      
      {/* Content */}
      <div className="p-3">
        {isLoading && orders.length === 0 ? (
          <div className="text-center py-8">
            <RefreshCw size={24} className="animate-spin text-slate-500 mx-auto mb-2" />
            <p className="text-sm text-slate-400">Loading...</p>
          </div>
        ) : error ? (
          <div className="text-center py-8">
            <AlertCircle size={24} className="text-rose-400 mx-auto mb-2" />
            <p className="text-sm text-rose-300">{error}</p>
            <button 
              onClick={fetchOrders}
              className="mt-2 text-xs text-emerald-400 hover:text-emerald-300"
            >
              Try Again
            </button>
          </div>
        ) : orders.length === 0 ? (
          <div className="text-center py-8">
            <ShoppingCart size={24} className="text-slate-500 mx-auto mb-2" />
            <p className="text-sm text-slate-400">No fillable orders</p>
            <p className="text-xs text-slate-500 mt-1">
              Covenant-locked orders will appear here
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Buy Orders (Taker sells tokens to get BCH) */}
            {buyOrders.length > 0 && (
              <div>
                <h4 className="text-[10px] font-semibold text-emerald-400 uppercase tracking-wider mb-2">
                  Buy Orders (Provide tokens → Get BCH)
                </h4>
                <div className="space-y-2">
                  {buyOrders.map(order => (
                    <OrderRow 
                      key={order.orderId} 
                      order={order}
                      onFillSuccess={handleFillSuccess}
                    />
                  ))}
                </div>
              </div>
            )}
            
            {/* Sell Orders (Taker provides BCH to get tokens) */}
            {sellOrders.length > 0 && (
              <div>
                <h4 className="text-[10px] font-semibold text-rose-400 uppercase tracking-wider mb-2">
                  Sell Orders (Provide BCH → Get tokens)
                </h4>
                <div className="space-y-2">
                  {sellOrders.map(order => (
                    <OrderRow 
                      key={order.orderId} 
                      order={order}
                      onFillSuccess={handleFillSuccess}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        
        {/* Last Updated */}
        {lastRefresh && (
          <p className="text-[10px] text-slate-500 text-center mt-3">
            Updated {lastRefresh.toLocaleTimeString()}
          </p>
        )}
      </div>
    </div>
  );
};

// =============================================================================
// Order Row Component
// =============================================================================

interface OrderRowProps {
  order: FillableOrder;
  onFillSuccess?: (txid: string) => void;
}

const OrderRow: React.FC<OrderRowProps> = ({ order, onFillSuccess }) => {
  const isBuy = order.covenantType === 'buy';
  
  return (
    <div className="bg-slate-900/50 rounded-lg p-2.5 flex items-center justify-between">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span className={`text-xs font-bold ${
            order.tokenType === 'YES' ? 'text-market-yes' : 'text-market-no'
          }`}>
            {order.tokenType}
          </span>
          <span className="text-xs text-slate-400">
            @ {formatPrice(order.price)}
          </span>
        </div>
        <div className="flex items-center gap-3 text-[10px]">
          <span className="text-slate-300">
            {formatTokens(order.remainingAmount)} tokens
          </span>
          <span className="text-slate-500">
            by {truncateAddress(order.maker)}
          </span>
        </div>
      </div>
      
      <OrderFillButton 
        order={order} 
        onFillSuccess={onFillSuccess}
        size="sm"
      />
    </div>
  );
};

export default FillableOrdersList;
