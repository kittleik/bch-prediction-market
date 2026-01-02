/**
 * Portfolio Page
 *
 * Comprehensive view of user's holdings, open orders, and order history
 * across all markets.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Briefcase,
  Coins,
  ClipboardList,
  History,
  DollarSign,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Clock,
  Wallet,
  ArrowLeft,
  X,
  Loader2,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { useWallet } from '../src/wallet';
import { useCovenantLocking } from '../src/wallet/useCovenantLocking';
import {
  getFillableOrders,
  getOrderHistory,
  FillableOrder,
  HistoricalOrder,
} from '../src/services/orderBookApi';
import { listMarkets, StoredMarket, claimMusd } from '../src/services/coordinatorApi';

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
  yesCategory?: string;
  noCategory?: string;
}

type HistoryEntryType = 'fill' | 'cancel';

interface HistoryEntry {
  id: string;
  orderId: string;
  order: HistoricalOrder;
  entryType: HistoryEntryType;
  eventDate: Date;
  displayAmount: string;
  marketQuestion?: string;
}

// =============================================================================
// Constants
// =============================================================================

const TOKEN_SCALE = 100000n;
const MUSD_SCALE = 1000000n;
const PRICE_SCALE = 100000000n;

// =============================================================================
// Component
// =============================================================================

export default function Portfolio() {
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

  // Order cancellation
  const { cancelOrderFromApi, isLocking: isCancelling, lockError: cancelError, lockStep: cancelStep } = useCovenantLocking();

  // State
  const [activeTab, setActiveTab] = useState<'holdings' | 'orders' | 'history'>('holdings');
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [tokenHoldings, setTokenHoldings] = useState<TokenHolding[]>([]);
  const [orders, setOrders] = useState<UserOrder[]>([]);
  const [historicalOrders, setHistoricalOrders] = useState<HistoricalOrder[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<UserOrder | null>(null);
  const [isClaimingMusd, setIsClaimingMusd] = useState(false);
  const [claimResult, setClaimResult] = useState<{ success: boolean; message?: string } | null>(null);

  // =============================================================================
  // MUSD Faucet
  // =============================================================================

  const handleClaimMusd = async () => {
    if (!tokenAddress) return;

    setIsClaimingMusd(true);
    setClaimResult(null);
    try {
      const result = await claimMusd(tokenAddress);
      setClaimResult(result);
      if (result.success) {
        refreshMusdBalance?.();
      }
    } catch (err: any) {
      setClaimResult({ success: false, message: err.message || 'Failed to claim' });
    }
    setIsClaimingMusd(false);
  };

  // =============================================================================
  // Data Fetching
  // =============================================================================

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
    if (!address || !tokenAddress || markets.length === 0) return;

    setIsLoadingOrders(true);
    try {
      const allOrders: UserOrder[] = [];

      for (const market of markets) {
        if (market.status !== 'active') continue;

        try {
          const response = await getFillableOrders(market.id);
          const userOrders = response.fillableOrders
            .filter(o => o.maker === address || o.maker === tokenAddress)
            .map(o => ({
              ...o,
              marketQuestion: market.question,
              yesCategory: market.yesCategoryTxid,
              noCategory: market.noCategoryTxid,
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

  // Fetch order history
  const fetchHistory = useCallback(async () => {
    if (!address) return;

    setIsLoadingHistory(true);
    try {
      const history = await getOrderHistory(address);
      // Add market questions to orders
      const enrichedHistory = history.map(order => {
        const market = markets.find(m => m.id === order.marketId);
        return {
          ...order,
          marketQuestion: market?.question,
        };
      });
      setHistoricalOrders(enrichedHistory as HistoricalOrder[]);
    } catch (err) {
      console.error('[Portfolio] Failed to fetch history:', err);
    } finally {
      setIsLoadingHistory(false);
    }
  }, [address, markets]);

  // Fetch data when tab changes
  useEffect(() => {
    if (activeTab === 'orders' && markets.length > 0) {
      fetchOrders();
    } else if (activeTab === 'history' && markets.length > 0) {
      fetchHistory();
    }
  }, [activeTab, markets, fetchOrders, fetchHistory]);

  // Transform historical orders into expanded history entries
  const historyEntries = useMemo((): HistoryEntry[] => {
    const entries: HistoryEntry[] = [];

    for (const order of historicalOrders) {
      const filledAmount = BigInt(order.filledAmount);
      const totalAmount = BigInt(order.amount);
      const wasCancelledWithFill = order.status === 'cancelled' && filledAmount > 0n;
      const market = markets.find(m => m.id === order.marketId);

      if (wasCancelledWithFill) {
        if (order.lastFilledAt) {
          entries.push({
            id: `${order.id}-fill`,
            orderId: order.id,
            order,
            entryType: 'fill',
            eventDate: new Date(order.lastFilledAt),
            displayAmount: order.filledAmount,
            marketQuestion: market?.question,
          });
        }

        const cancelDate = order.cancelledAt
          ? new Date(order.cancelledAt)
          : new Date(order.createdAt);
        entries.push({
          id: `${order.id}-cancel`,
          orderId: order.id,
          order,
          entryType: 'cancel',
          eventDate: cancelDate,
          displayAmount: (totalAmount - filledAmount).toString(),
          marketQuestion: market?.question,
        });
      } else {
        const eventDate = order.status === 'cancelled' && order.cancelledAt
          ? new Date(order.cancelledAt)
          : order.status === 'filled' && order.lastFilledAt
            ? new Date(order.lastFilledAt)
            : new Date(order.createdAt);

        entries.push({
          id: order.id,
          orderId: order.id,
          order,
          entryType: order.status === 'cancelled' ? 'cancel' : 'fill',
          eventDate,
          displayAmount: order.status === 'cancelled' ? order.remainingAmount : order.filledAmount,
          marketQuestion: market?.question,
        });
      }
    }

    entries.sort((a, b) => b.eventDate.getTime() - a.eventDate.getTime());
    return entries;
  }, [historicalOrders, markets]);

  // Refresh all data
  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        refreshBalance(),
        refreshMusdBalance(),
        activeTab === 'orders' ? fetchOrders() : Promise.resolve(),
        activeTab === 'history' ? fetchHistory() : Promise.resolve(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };

  // =============================================================================
  // Order Cancellation
  // =============================================================================

  // Show confirmation dialog
  const showCancelConfirmation = useCallback((order: UserOrder) => {
    setOrderToCancel(order);
  }, []);

  // Handle order cancellation (after confirmation)
  const handleCancelOrder = useCallback(async (order: UserOrder) => {
    setOrderToCancel(null);

    // Determine the token category based on the order's token type
    const tokenCategory = order.tokenType === 'YES' ? order.yesCategory : order.noCategory;
    if (!tokenCategory) {
      console.error('[Portfolio] Cannot cancel order: token category not available');
      return;
    }

    setCancellingOrderId(order.orderId);
    console.log('[Portfolio] Starting cancel for order:', order.orderId);
    try {
      const result = await cancelOrderFromApi(order, tokenCategory);
      if (result.success) {
        console.log('[Portfolio] Order cancelled successfully:', result.txid);
        // Remove the cancelled order from the list
        setOrders(prev => prev.filter(o => o.orderId !== order.orderId));
      }
    } catch (err) {
      console.error('[Portfolio] Cancel error:', err);
    } finally {
      setCancellingOrderId(null);
    }
  }, [cancelOrderFromApi]);

  // =============================================================================
  // Formatting Helpers
  // =============================================================================

  const formatMusd = (amount: bigint): string => {
    const value = Number(amount) / Number(MUSD_SCALE);
    return value.toFixed(2);
  };

  const formatTokens = (amount: bigint): string => {
    const value = Number(amount) / Number(TOKEN_SCALE);
    return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  };

  const formatPrice = (priceStr: string): string => {
    const price = BigInt(priceStr);
    const value = Number(price) / Number(PRICE_SCALE);
    return `$${value.toFixed(2)}`;
  };

  // =============================================================================
  // Navigation
  // =============================================================================

  const handleNavigateToMarket = (marketId: string) => {
    navigate(`/market/${marketId}`);
  };

  const handleViewOnExplorer = (e: React.MouseEvent, txid: string) => {
    e.stopPropagation();
    window.open(`https://chipnet.imaginary.cash/tx/${txid}`, '_blank');
  };

  // =============================================================================
  // Render
  // =============================================================================

  // Not connected state
  if (!isConnected) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16">
        <div className="text-center">
          <Wallet size={48} className="mx-auto text-slate-600 mb-4" />
          <h1 className="text-2xl font-bold text-white mb-2">Connect Your Wallet</h1>
          <p className="text-slate-400 mb-6">
            Connect your wallet to view your portfolio, orders, and history.
          </p>
        </div>
      </div>
    );
  }

  const displayMusd = musdBalance ? formatMusd(musdBalance) : '0.00';
  const isLoading = isLoadingBalance || isLoadingOrders || isLoadingHistory || isRefreshing;

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate(-1)}
            className="p-2 text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-white flex items-center gap-3">
              <Briefcase className="text-bch-green" size={28} />
              Portfolio
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Manage your holdings and orders
            </p>
          </div>
        </div>
        <button
          onClick={handleRefresh}
          disabled={isLoading}
          className="flex items-center gap-2 px-4 py-2 bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-lg text-sm text-slate-300 hover:text-white transition-colors disabled:opacity-50"
        >
          <RefreshCw size={16} className={isLoading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-6 border-b border-slate-700">
        <button
          onClick={() => setActiveTab('holdings')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'holdings'
              ? 'text-white border-bch-green'
              : 'text-slate-400 border-transparent hover:text-white'
          }`}
        >
          <Coins size={18} />
          Holdings
        </button>
        <button
          onClick={() => setActiveTab('orders')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'orders'
              ? 'text-white border-bch-green'
              : 'text-slate-400 border-transparent hover:text-white'
          }`}
        >
          <ClipboardList size={18} />
          Open Orders
          {orders.length > 0 && (
            <span className="bg-bch-green text-white text-xs px-2 py-0.5 rounded-full">
              {orders.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'history'
              ? 'text-white border-bch-green'
              : 'text-slate-400 border-transparent hover:text-white'
          }`}
        >
          <History size={18} />
          Order History
        </button>
      </div>

      {/* Tab Content */}
      <div className="bg-slate-800/50 border border-slate-700 rounded-xl overflow-hidden">
        {/* Holdings Tab */}
        {activeTab === 'holdings' && (
          <div className="p-6">
            {/* MUSD Balance Card */}
            <div className={`rounded-xl p-6 mb-6 ${
              musdBalance && musdBalance > 0n
                ? 'bg-gradient-to-r from-emerald-900/30 to-emerald-800/20 border border-emerald-700/30'
                : 'bg-gradient-to-r from-amber-900/20 to-orange-900/20 border border-amber-700/30'
            }`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className={`w-14 h-14 rounded-full flex items-center justify-center ${
                    musdBalance && musdBalance > 0n ? 'bg-emerald-500/20' : 'bg-amber-500/20'
                  }`}>
                    <DollarSign size={28} className={musdBalance && musdBalance > 0n ? 'text-emerald-400' : 'text-amber-400'} />
                  </div>
                  <div>
                    <p className={`text-sm ${musdBalance && musdBalance > 0n ? 'text-emerald-300/70' : 'text-amber-300/70'}`}>
                      MUSD Balance
                    </p>
                    <p className="text-3xl font-bold text-white">${displayMusd}</p>
                  </div>
                </div>

                {/* Get MUSD button when balance is 0 */}
                {(!musdBalance || musdBalance === 0n) && (
                  <button
                    onClick={handleClaimMusd}
                    disabled={isClaimingMusd}
                    className="flex items-center gap-2 px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                  >
                    {isClaimingMusd ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Sending...
                      </>
                    ) : (
                      <>
                        <Coins size={16} />
                        Get tMUSD
                        <ArrowRight size={14} />
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Zero balance info */}
              {(!musdBalance || musdBalance === 0n) && (
                <div className="mt-4 pt-4 border-t border-amber-700/30">
                  <p className="text-sm text-slate-400">
                    You need MUSD to place orders and trade. Click "Get tMUSD" to receive 1000 test MUSD for free.
                  </p>
                  {claimResult && (
                    <p className={`mt-2 text-sm ${claimResult.success ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {claimResult.success ? '1000 tMUSD sent to your wallet!' : claimResult.message}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Token Holdings */}
            <h3 className="text-sm font-semibold text-slate-400 uppercase tracking-wide mb-4">
              Prediction Tokens
            </h3>

            {isLoadingBalance ? (
              <div className="text-center py-12">
                <RefreshCw size={24} className="mx-auto text-slate-500 animate-spin mb-3" />
                <p className="text-slate-400">Loading holdings...</p>
              </div>
            ) : tokenHoldings.length > 0 ? (
              <div className="space-y-3">
                {tokenHoldings.map((holding, idx) => (
                  <div
                    key={idx}
                    onClick={() => holding.marketId && handleNavigateToMarket(holding.marketId)}
                    className={`flex items-center justify-between p-4 bg-slate-700/30 rounded-lg transition-colors ${
                      holding.marketId ? 'cursor-pointer hover:bg-slate-700/50' : ''
                    }`}
                  >
                    <div className="flex items-center gap-4">
                      <div className={`w-12 h-12 rounded-full flex items-center justify-center ${
                        holding.tokenType === 'YES'
                          ? 'bg-emerald-500/20'
                          : holding.tokenType === 'NO'
                            ? 'bg-rose-500/20'
                            : 'bg-slate-600'
                      }`}>
                        <span className={`text-sm font-bold ${
                          holding.tokenType === 'YES'
                            ? 'text-emerald-400'
                            : holding.tokenType === 'NO'
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}>
                          {holding.tokenType || '?'}
                        </span>
                      </div>
                      <div>
                        <p className="text-white font-medium">
                          {holding.marketQuestion || `Token ${holding.category.slice(0, 8)}...`}
                        </p>
                        <p className="text-sm text-slate-400">
                          {holding.tokenType} shares
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-bold text-white">
                        {formatTokens(holding.amount)}
                      </p>
                      <p className="text-xs text-slate-500">shares</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-12">
                <Coins size={32} className="mx-auto text-slate-600 mb-3" />
                <p className="text-slate-400 mb-1">No prediction tokens</p>
                <p className="text-sm text-slate-500">
                  Trade on markets to acquire YES or NO shares
                </p>
              </div>
            )}
          </div>
        )}

        {/* Open Orders Tab */}
        {activeTab === 'orders' && (
          <div>
            {isLoadingOrders ? (
              <div className="text-center py-12">
                <RefreshCw size={24} className="mx-auto text-slate-500 animate-spin mb-3" />
                <p className="text-slate-400">Loading orders...</p>
              </div>
            ) : orders.length > 0 ? (
              <div className="divide-y divide-slate-700">
                {/* Table Header - Desktop only */}
                <div className="hidden md:grid grid-cols-[120px_1fr_80px_70px_140px] gap-4 px-6 py-3 bg-slate-800/50 text-xs font-medium text-slate-400 uppercase tracking-wide">
                  <div>Type</div>
                  <div>Market</div>
                  <div className="text-right">Amount</div>
                  <div className="text-right">Price</div>
                  <div className="text-right">Actions</div>
                </div>

                {/* Orders */}
                {orders.map((order) => (
                  <div
                    key={order.orderId}
                    onClick={() => handleNavigateToMarket(order.marketId)}
                    className="hover:bg-slate-700/30 cursor-pointer"
                  >
                    {/* Mobile Card View */}
                    <div className="md:hidden p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                            order.side === 'buy'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : 'bg-rose-500/20 text-rose-400'
                          }`}>
                            {order.side.toUpperCase()}
                          </span>
                          <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                            order.tokenType === 'YES'
                              ? 'bg-emerald-500/10 text-emerald-300'
                              : 'bg-rose-500/10 text-rose-300'
                          }`}>
                            {order.tokenType}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={(e) => handleViewOnExplorer(e, order.lockTxid)}
                            className="p-2 text-slate-500 hover:text-bch-green transition-colors"
                          >
                            <ExternalLink size={16} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              showCancelConfirmation(order);
                            }}
                            disabled={cancellingOrderId === order.orderId || !order.yesCategory || !order.noCategory}
                            className={`text-xs px-2 py-1 rounded transition-colors flex items-center gap-1 ${
                              cancellingOrderId === order.orderId
                                ? 'bg-slate-700 text-slate-400 cursor-wait'
                                : 'bg-rose-900/30 text-rose-400 hover:bg-rose-900/50'
                            }`}
                          >
                            {cancellingOrderId === order.orderId ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <>
                                <X size={12} />
                                Cancel
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <p className="text-sm text-slate-300 line-clamp-2">
                        {order.marketQuestion || order.marketId}
                      </p>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-slate-400">
                          {formatTokens(BigInt(order.remainingAmount))} shares
                        </span>
                        <span className="font-mono text-white">
                          {formatPrice(order.price)}
                        </span>
                      </div>
                    </div>

                    {/* Desktop Table Row */}
                    <div className="hidden md:grid grid-cols-[120px_1fr_80px_70px_140px] gap-4 px-6 py-4 items-center">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                          order.side === 'buy'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-rose-500/20 text-rose-400'
                        }`}>
                          {order.side.toUpperCase()}
                        </span>
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                          order.tokenType === 'YES'
                            ? 'bg-emerald-500/10 text-emerald-300'
                            : 'bg-rose-500/10 text-rose-300'
                        }`}>
                          {order.tokenType}
                        </span>
                      </div>
                      <div className="text-sm text-slate-300 truncate">
                        {order.marketQuestion || order.marketId}
                      </div>
                      <div className="text-right text-sm font-mono text-white">
                        {formatTokens(BigInt(order.remainingAmount))}
                      </div>
                      <div className="text-right text-sm font-mono text-slate-300">
                        {formatPrice(order.price)}
                      </div>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={(e) => handleViewOnExplorer(e, order.lockTxid)}
                          className="p-2 text-slate-500 hover:text-bch-green transition-colors"
                          title="View on explorer"
                        >
                          <ExternalLink size={16} />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            showCancelConfirmation(order);
                          }}
                          disabled={cancellingOrderId === order.orderId || !order.yesCategory || !order.noCategory}
                          className={`text-xs px-2 py-1 rounded transition-colors flex items-center gap-1 ${
                            cancellingOrderId === order.orderId
                              ? 'bg-slate-700 text-slate-400 cursor-wait'
                              : 'bg-rose-900/30 text-rose-400 hover:bg-rose-900/50'
                          }`}
                          title={
                            !order.yesCategory || !order.noCategory
                              ? 'Token categories not loaded'
                              : 'Cancel order and reclaim funds'
                          }
                        >
                          {cancellingOrderId === order.orderId ? (
                            <>
                              <Loader2 size={12} className="animate-spin" />
                              {cancelStep === 'signing' ? 'Processing...' : cancelStep === 'confirming' ? 'Confirming...' : 'Cancelling...'}
                            </>
                          ) : (
                            <>
                              <X size={12} />
                              Cancel
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-12">
                <ClipboardList size={32} className="mx-auto text-slate-600 mb-3" />
                <p className="text-slate-400 mb-1">No open orders</p>
                <p className="text-sm text-slate-500">
                  Place limit orders from market pages
                </p>
              </div>
            )}

            {/* Cancel Error Message */}
            {cancelError && (
              <div className="mx-6 mb-4 p-3 bg-rose-900/30 border border-rose-700/50 rounded-lg">
                <div className="flex items-center gap-2 text-rose-400 text-sm">
                  <AlertTriangle size={16} />
                  <span>{cancelError}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Order History Tab */}
        {activeTab === 'history' && (
          <div>
            {isLoadingHistory ? (
              <div className="text-center py-12">
                <RefreshCw size={24} className="mx-auto text-slate-500 animate-spin mb-3" />
                <p className="text-slate-400">Loading history...</p>
              </div>
            ) : historyEntries.length > 0 ? (
              <div className="divide-y divide-slate-700">
                {/* Table Header - Desktop only */}
                <div className="hidden md:grid grid-cols-[100px_100px_1fr_100px_70px_90px_50px] gap-3 px-6 py-3 bg-slate-800/50 text-xs font-medium text-slate-400 uppercase tracking-wide">
                  <div>Status</div>
                  <div>Type</div>
                  <div>Market</div>
                  <div className="text-right">Amount</div>
                  <div className="text-right">Price</div>
                  <div className="text-right">Date</div>
                  <div className="text-right">Tx</div>
                </div>

                {/* History Entries */}
                {historyEntries.map((entry) => {
                  const { order, entryType, eventDate, displayAmount, marketQuestion } = entry;
                  const isFillEntry = entryType === 'fill';
                  const isPartialFill = isFillEntry && order.status !== 'filled';

                  const statusConfig = isFillEntry
                    ? isPartialFill
                      ? { icon: Clock, color: 'text-amber-400', bg: 'bg-amber-900/30', label: 'Partial Fill' }
                      : { icon: CheckCircle2, color: 'text-emerald-400', bg: 'bg-emerald-900/30', label: 'Filled' }
                    : { icon: XCircle, color: 'text-rose-400', bg: 'bg-rose-900/30', label: 'Cancelled' };

                  const StatusIcon = statusConfig.icon;

                  return (
                    <div
                      key={entry.id}
                      onClick={() => handleNavigateToMarket(order.marketId)}
                      className="hover:bg-slate-700/30 cursor-pointer"
                    >
                      {/* Mobile Card View */}
                      <div className="md:hidden p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded font-medium ${statusConfig.bg} ${statusConfig.color}`}>
                              <StatusIcon size={12} />
                              {statusConfig.label}
                            </span>
                            <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                              order.side === 'buy'
                                ? 'bg-emerald-500/20 text-emerald-400'
                                : 'bg-rose-500/20 text-rose-400'
                            }`}>
                              {order.side.toUpperCase()}
                            </span>
                            <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                              order.tokenType.toUpperCase() === 'YES'
                                ? 'bg-emerald-500/10 text-emerald-300'
                                : 'bg-rose-500/10 text-rose-300'
                            }`}>
                              {order.tokenType.toUpperCase()}
                            </span>
                          </div>
                          {order.lockTxid && (
                            <button
                              onClick={(e) => handleViewOnExplorer(e, order.lockTxid!)}
                              className="p-1.5 text-slate-500 hover:text-bch-green transition-colors"
                            >
                              <ExternalLink size={14} />
                            </button>
                          )}
                        </div>
                        <p className="text-sm text-slate-300 line-clamp-2">
                          {marketQuestion || order.marketId}
                        </p>
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-slate-400">
                            {formatTokens(BigInt(displayAmount))}/{formatTokens(BigInt(order.amount))} @ {formatPrice(order.price)}
                          </span>
                          <span className="text-xs text-slate-500">
                            {eventDate.toLocaleDateString()}
                          </span>
                        </div>
                      </div>

                      {/* Desktop Table Row */}
                      <div className="hidden md:grid grid-cols-[100px_100px_1fr_100px_70px_90px_50px] gap-3 px-6 py-4 items-center">
                        <div>
                          <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded font-medium ${statusConfig.bg} ${statusConfig.color}`}>
                            <StatusIcon size={12} />
                            {statusConfig.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                            order.side === 'buy'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : 'bg-rose-500/20 text-rose-400'
                          }`}>
                            {order.side.toUpperCase()}
                          </span>
                          <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                            order.tokenType.toUpperCase() === 'YES'
                              ? 'bg-emerald-500/10 text-emerald-300'
                              : 'bg-rose-500/10 text-rose-300'
                          }`}>
                            {order.tokenType.toUpperCase()}
                          </span>
                        </div>
                        <div className="text-sm text-slate-300 truncate">
                          {marketQuestion || order.marketId}
                        </div>
                        <div className="text-right text-sm font-mono text-white">
                          {formatTokens(BigInt(displayAmount))}/{formatTokens(BigInt(order.amount))}
                        </div>
                        <div className="text-right text-sm font-mono text-slate-300">
                          {formatPrice(order.price)}
                        </div>
                        <div className="text-right text-xs text-slate-400">
                          {eventDate.toLocaleDateString()}
                        </div>
                        <div className="text-right">
                          {order.lockTxid && (
                            <button
                              onClick={(e) => handleViewOnExplorer(e, order.lockTxid!)}
                              className="p-1.5 text-slate-500 hover:text-bch-green transition-colors"
                              title="View on explorer"
                            >
                              <ExternalLink size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-12">
                <History size={32} className="mx-auto text-slate-600 mb-3" />
                <p className="text-slate-400 mb-1">No order history</p>
                <p className="text-sm text-slate-500">
                  Filled and cancelled orders will appear here
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Cancel Confirmation Dialog */}
      {orderToCancel && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/60 z-40"
            onClick={() => setOrderToCancel(null)}
          />

          {/* Dialog */}
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl max-w-md w-full p-6 animate-in fade-in zoom-in-95 duration-200">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-rose-500/20 flex items-center justify-center">
                  <AlertTriangle size={20} className="text-rose-400" />
                </div>
                <h3 className="text-lg font-semibold text-white">Cancel Order</h3>
              </div>

              <p className="text-slate-300 mb-4">
                Are you sure you want to cancel this order?
              </p>

              {/* Order Details */}
              <div className="bg-slate-700/30 rounded-lg p-4 mb-6 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Type</span>
                  <span className="text-white flex items-center gap-2">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                      orderToCancel.side === 'buy'
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-rose-500/20 text-rose-400'
                    }`}>
                      {orderToCancel.side.toUpperCase()}
                    </span>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded ${
                      orderToCancel.tokenType === 'YES'
                        ? 'bg-emerald-500/10 text-emerald-300'
                        : 'bg-rose-500/10 text-rose-300'
                    }`}>
                      {orderToCancel.tokenType}
                    </span>
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Amount</span>
                  <span className="font-mono text-white">
                    {formatTokens(BigInt(orderToCancel.remainingAmount))} shares
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Price</span>
                  <span className="font-mono text-white">
                    {formatPrice(orderToCancel.price)}
                  </span>
                </div>
                {orderToCancel.marketQuestion && (
                  <div className="pt-2 border-t border-slate-600">
                    <p className="text-xs text-slate-400 truncate">
                      {orderToCancel.marketQuestion}
                    </p>
                  </div>
                )}
              </div>

              {/* Actions */}
              <div className="flex gap-3">
                <button
                  onClick={() => setOrderToCancel(null)}
                  className="flex-1 px-4 py-2.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-medium transition-colors"
                >
                  Keep Order
                </button>
                <button
                  onClick={() => handleCancelOrder(orderToCancel)}
                  className="flex-1 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-medium transition-colors"
                >
                  Cancel Order
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
