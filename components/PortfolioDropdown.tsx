/**
 * Portfolio Dropdown Component
 *
 * Shows user's MUSD balance, token holdings, and active orders
 * in a compact dropdown menu for the navbar.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Briefcase,
  ChevronDown,
  DollarSign,
  Coins,
  ClipboardList,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';
import { useWallet } from '../src/wallet';
import { getFillableOrders, FillableOrder } from '../src/services/orderBookApi';
import { listMarkets, StoredMarket } from '../src/services/coordinatorApi';

// =============================================================================
// Types
// =============================================================================

interface TokenHolding {
  category: string;
  amount: bigint;
  marketId?: string;
  tokenType?: 'YES' | 'NO';
  marketQuestion?: string;
}

interface UserOrder extends FillableOrder {
  marketQuestion?: string;
}

// =============================================================================
// Constants
// =============================================================================

const TOKEN_SCALE = 100000n; // 100,000 raw = 1 token
const MUSD_SCALE = 1000000n; // 1,000,000 raw = 1 MUSD
const PRICE_SCALE = 100000000n; // 100,000,000 = $1.00

// =============================================================================
// Component
// =============================================================================

const PortfolioDropdown: React.FC = () => {
  const navigate = useNavigate();
  const {
    isConnected,
    address,
    tokenAddress,
    balance,
    musdBalance,
    isLoadingBalance,
    refreshBalance,
    refreshMusdBalance,
  } = useWallet();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'holdings' | 'orders'>('holdings');
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [orders, setOrders] = useState<UserOrder[]>([]);
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [tokenHoldings, setTokenHoldings] = useState<TokenHolding[]>([]);

  // Fetch markets on mount
  useEffect(() => {
    const fetchMarkets = async () => {
      try {
        const marketList = await listMarkets();
        setMarkets(marketList);
      } catch (err) {
        console.error('[Portfolio] Failed to fetch markets:', err);
      }
    };
    fetchMarkets();
  }, []);

  // Process token holdings when balance or markets change
  useEffect(() => {
    if (!balance?.tokens || markets.length === 0) {
      setTokenHoldings([]);
      return;
    }

    const holdings: TokenHolding[] = [];

    for (const [category, info] of balance.tokens.entries()) {
      if (info.fungible > 0n) {
        // Try to match to a market
        const market = markets.find(
          m => m.yesCategoryTxid === category || m.noCategoryTxid === category
        );

        holdings.push({
          category,
          amount: info.fungible,
          marketId: market?.id,
          tokenType: market?.yesCategoryTxid === category ? 'YES' :
                     market?.noCategoryTxid === category ? 'NO' : undefined,
          marketQuestion: market?.question,
        });
      }
    }

    setTokenHoldings(holdings);
  }, [balance, markets]);

  // Fetch user's active orders
  const fetchOrders = useCallback(async () => {
    if (!address || !tokenAddress) return;

    setIsLoadingOrders(true);
    try {
      const allOrders: UserOrder[] = [];

      // Fetch orders from all markets
      for (const market of markets) {
        if (market.status !== 'active') continue;

        try {
          const response = await getFillableOrders(market.id);
          // Filter to only user's orders
          const userOrders = response.fillableOrders
            .filter(o => o.maker === address || o.maker === tokenAddress)
            .map(o => ({
              ...o,
              marketQuestion: market.question,
            }));
          allOrders.push(...userOrders);
        } catch {
          // Silently skip markets that fail
        }
      }

      setOrders(allOrders);
    } catch (err) {
      console.error('[Portfolio] Failed to fetch orders:', err);
    } finally {
      setIsLoadingOrders(false);
    }
  }, [address, tokenAddress, markets]);

  // Fetch orders when tab switches to orders
  useEffect(() => {
    if (isOpen && activeTab === 'orders') {
      fetchOrders();
    }
  }, [isOpen, activeTab, fetchOrders]);

  // Refresh all data
  const handleRefresh = async () => {
    await Promise.all([
      refreshBalance(),
      refreshMusdBalance(),
      fetchOrders(),
    ]);
  };

  // Navigate to market and close dropdown
  const handleNavigateToMarket = (marketId: string) => {
    setIsOpen(false);
    navigate(`/market/${marketId}`);
  };

  // View order on explorer
  const handleViewOnExplorer = (e: React.MouseEvent, txid: string) => {
    e.stopPropagation(); // Prevent triggering row click
    const explorerUrl = `https://chipnet.imaginary.cash/tx/${txid}`;
    window.open(explorerUrl, '_blank');
  };

  // Format MUSD amount
  const formatMusd = (amount: bigint): string => {
    const value = Number(amount) / Number(MUSD_SCALE);
    return value.toFixed(2);
  };

  // Format token amount
  const formatTokens = (amount: bigint): string => {
    const value = Number(amount) / Number(TOKEN_SCALE);
    return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  };

  // Format price
  const formatPrice = (priceStr: string): string => {
    const price = BigInt(priceStr);
    const value = Number(price) / Number(PRICE_SCALE);
    return `$${value.toFixed(2)}`;
  };

  // Don't render if not connected
  if (!isConnected) {
    return null;
  }

  const displayMusd = musdBalance ? formatMusd(musdBalance) : '0.00';
  const hasHoldings = tokenHoldings.length > 0 || (musdBalance && musdBalance > 0n);
  const hasOrders = orders.length > 0;

  return (
    <div className="relative hidden md:block">
      {/* Trigger Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-lg px-3 py-1.5 transition-colors"
      >
        <Briefcase size={16} className="text-slate-400" />
        <span className="text-sm font-medium text-slate-200">
          ${displayMusd}
        </span>
        <ChevronDown
          size={14}
          className={`text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Dropdown Panel */}
      {isOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40"
            onClick={() => setIsOpen(false)}
          />

          <div className="absolute right-0 top-full mt-2 w-80 bg-slate-800 border border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
            {/* Header */}
            <div className="p-3 border-b border-slate-700 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Briefcase size={16} className="text-bch-green" />
                Portfolio
              </h3>
              <button
                onClick={handleRefresh}
                disabled={isLoadingBalance || isLoadingOrders}
                className="p-1 text-slate-400 hover:text-white transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={isLoadingBalance || isLoadingOrders ? 'animate-spin' : ''}
                />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex border-b border-slate-700">
              <button
                onClick={() => setActiveTab('holdings')}
                className={`flex-1 px-4 py-2 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  activeTab === 'holdings'
                    ? 'text-white border-b-2 border-bch-green bg-slate-700/30'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Coins size={14} />
                Holdings
              </button>
              <button
                onClick={() => setActiveTab('orders')}
                className={`flex-1 px-4 py-2 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  activeTab === 'orders'
                    ? 'text-white border-b-2 border-bch-green bg-slate-700/30'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ClipboardList size={14} />
                Orders
                {orders.length > 0 && (
                  <span className="bg-bch-green text-white text-[10px] px-1.5 py-0.5 rounded-full">
                    {orders.length}
                  </span>
                )}
              </button>
            </div>

            {/* Content */}
            <div className="max-h-64 overflow-y-auto">
              {activeTab === 'holdings' ? (
                <div className="p-3 space-y-3">
                  {/* MUSD Balance */}
                  <div className="flex items-center justify-between p-2 bg-slate-700/30 rounded-lg">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-full bg-emerald-500/20 flex items-center justify-center">
                        <DollarSign size={16} className="text-emerald-400" />
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">MUSD Balance</p>
                        <p className="text-sm font-semibold text-white">${displayMusd}</p>
                      </div>
                    </div>
                  </div>

                  {/* Token Holdings */}
                  {tokenHoldings.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-500 font-medium uppercase tracking-wide">
                        Prediction Tokens
                      </p>
                      {tokenHoldings.map((holding, idx) => (
                        <div
                          key={idx}
                          onClick={() => holding.marketId && handleNavigateToMarket(holding.marketId)}
                          className={`flex items-center justify-between p-2 bg-slate-700/30 rounded-lg transition-colors ${
                            holding.marketId
                              ? 'cursor-pointer hover:bg-slate-600/50'
                              : ''
                          }`}
                        >
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                              holding.tokenType === 'YES'
                                ? 'bg-emerald-500/20'
                                : holding.tokenType === 'NO'
                                  ? 'bg-rose-500/20'
                                  : 'bg-slate-600'
                            }`}>
                              <span className={`text-xs font-bold ${
                                holding.tokenType === 'YES'
                                  ? 'text-emerald-400'
                                  : holding.tokenType === 'NO'
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                              }`}>
                                {holding.tokenType || '?'}
                              </span>
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs text-slate-400 truncate">
                                {holding.marketQuestion || holding.category.slice(0, 16) + '...'}
                              </p>
                              <p className="text-sm font-semibold text-white">
                                {formatTokens(holding.amount)} shares
                              </p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : !isLoadingBalance && (
                    <div className="text-center py-4">
                      <Coins size={24} className="mx-auto text-slate-600 mb-2" />
                      <p className="text-xs text-slate-500">No prediction tokens yet</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3 space-y-2">
                  {isLoadingOrders ? (
                    <div className="text-center py-6">
                      <RefreshCw size={20} className="mx-auto text-slate-500 animate-spin mb-2" />
                      <p className="text-xs text-slate-500">Loading orders...</p>
                    </div>
                  ) : orders.length > 0 ? (
                    orders.map((order) => (
                      <div
                        key={order.orderId}
                        onClick={() => handleNavigateToMarket(order.marketId)}
                        className="p-2 bg-slate-700/30 rounded-lg cursor-pointer hover:bg-slate-600/50 transition-colors"
                      >
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-2">
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              order.side === 'buy'
                                ? 'bg-emerald-500/20 text-emerald-400'
                                : 'bg-rose-500/20 text-rose-400'
                            }`}>
                              {order.side.toUpperCase()}
                            </span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              order.tokenType === 'YES'
                                ? 'bg-emerald-500/10 text-emerald-300'
                                : 'bg-rose-500/10 text-rose-300'
                            }`}>
                              {order.tokenType}
                            </span>
                          </div>
                          <button
                            onClick={(e) => handleViewOnExplorer(e, order.lockTxid)}
                            className="p-1 text-slate-500 hover:text-bch-green transition-colors"
                            title="View on explorer"
                          >
                            <ExternalLink size={12} />
                          </button>
                        </div>
                        <p className="text-xs text-slate-400 truncate mb-1">
                          {order.marketQuestion || order.marketId}
                        </p>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-300">
                            {formatTokens(BigInt(order.remainingAmount))} @ {formatPrice(order.price)}
                          </span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="text-center py-6">
                      <ClipboardList size={24} className="mx-auto text-slate-600 mb-2" />
                      <p className="text-xs text-slate-500">No active orders</p>
                      <p className="text-[10px] text-slate-600 mt-1">
                        Place limit orders from the market page
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer with info */}
            <div className="px-3 py-2 border-t border-slate-700 bg-slate-800/50">
              <p className="text-[10px] text-slate-500 text-center">
                {activeTab === 'orders' && orders.length > 0 && (
                  <>Click to view market, or <ExternalLink size={10} className="inline" /> for explorer</>
                )}
                {activeTab === 'holdings' && !hasHoldings && (
                  <>Trade on markets to see your holdings here</>
                )}
                {activeTab === 'holdings' && hasHoldings && (
                  <>Click to view market</>
                )}
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default PortfolioDropdown;
