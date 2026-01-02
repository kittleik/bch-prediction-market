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
} from 'lucide-react';
import { useWallet } from '../src/wallet';
import {
  getFillableOrders,
  getOrderHistory,
  FillableOrder,
  HistoricalOrder,
} from '../src/services/orderBookApi';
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

  // State
  const [activeTab, setActiveTab] = useState<'holdings' | 'orders' | 'history'>('holdings');
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [tokenHoldings, setTokenHoldings] = useState<TokenHolding[]>([]);
  const [orders, setOrders] = useState<UserOrder[]>([]);
  const [historicalOrders, setHistoricalOrders] = useState<HistoricalOrder[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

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
            <div className="bg-gradient-to-r from-emerald-900/30 to-emerald-800/20 border border-emerald-700/30 rounded-xl p-6 mb-6">
              <div className="flex items-center gap-4">
                <div className="w-14 h-14 rounded-full bg-emerald-500/20 flex items-center justify-center">
                  <DollarSign size={28} className="text-emerald-400" />
                </div>
                <div>
                  <p className="text-sm text-emerald-300/70">MUSD Balance</p>
                  <p className="text-3xl font-bold text-white">${displayMusd}</p>
                </div>
              </div>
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
                {/* Table Header */}
                <div className="grid grid-cols-6 gap-4 px-6 py-3 bg-slate-800/50 text-xs font-medium text-slate-400 uppercase tracking-wide">
                  <div>Type</div>
                  <div className="col-span-2">Market</div>
                  <div className="text-right">Amount</div>
                  <div className="text-right">Price</div>
                  <div className="text-right">Actions</div>
                </div>

                {/* Orders */}
                {orders.map((order) => (
                  <div
                    key={order.orderId}
                    onClick={() => handleNavigateToMarket(order.marketId)}
                    className="grid grid-cols-6 gap-4 px-6 py-4 hover:bg-slate-700/30 cursor-pointer items-center"
                  >
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-bold px-2 py-1 rounded ${
                        order.side === 'buy'
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-rose-500/20 text-rose-400'
                      }`}>
                        {order.side.toUpperCase()}
                      </span>
                      <span className={`text-xs font-bold px-2 py-1 rounded ${
                        order.tokenType === 'YES'
                          ? 'bg-emerald-500/10 text-emerald-300'
                          : 'bg-rose-500/10 text-rose-300'
                      }`}>
                        {order.tokenType}
                      </span>
                    </div>
                    <div className="col-span-2 text-sm text-slate-300 truncate">
                      {order.marketQuestion || order.marketId}
                    </div>
                    <div className="text-right text-sm font-mono text-white">
                      {formatTokens(BigInt(order.remainingAmount))}
                    </div>
                    <div className="text-right text-sm font-mono text-slate-300">
                      {formatPrice(order.price)}
                    </div>
                    <div className="text-right">
                      <button
                        onClick={(e) => handleViewOnExplorer(e, order.lockTxid)}
                        className="p-2 text-slate-500 hover:text-bch-green transition-colors"
                        title="View on explorer"
                      >
                        <ExternalLink size={16} />
                      </button>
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
                {/* Table Header */}
                <div className="grid grid-cols-7 gap-4 px-6 py-3 bg-slate-800/50 text-xs font-medium text-slate-400 uppercase tracking-wide">
                  <div>Status</div>
                  <div>Type</div>
                  <div className="col-span-2">Market</div>
                  <div className="text-right">Amount</div>
                  <div className="text-right">Price</div>
                  <div className="text-right">Date</div>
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
                      className="grid grid-cols-7 gap-4 px-6 py-4 hover:bg-slate-700/30 cursor-pointer items-center"
                    >
                      <div>
                        <span className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded font-medium ${statusConfig.bg} ${statusConfig.color}`}>
                          <StatusIcon size={12} />
                          {statusConfig.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-bold px-2 py-1 rounded ${
                          order.side === 'buy'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-rose-500/20 text-rose-400'
                        }`}>
                          {order.side.toUpperCase()}
                        </span>
                        <span className={`text-xs font-bold px-2 py-1 rounded ${
                          order.tokenType.toUpperCase() === 'YES'
                            ? 'bg-emerald-500/10 text-emerald-300'
                            : 'bg-rose-500/10 text-rose-300'
                        }`}>
                          {order.tokenType.toUpperCase()}
                        </span>
                      </div>
                      <div className="col-span-2 text-sm text-slate-300 truncate">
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
    </div>
  );
}
