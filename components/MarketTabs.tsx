
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Holder, Trade, OutcomeType, Market } from '../types';
import { MOCK_HOLDERS, MOCK_TRADES } from '../constants';
import { Users, Activity, BarChart3, ClipboardList, ExternalLink, Loader2, History, CheckCircle2, XCircle, Clock, X, AlertTriangle } from 'lucide-react';
import { useWallet } from '../src/wallet';
import { useCovenantLocking } from '../src/wallet/useCovenantLocking';
import { getFillableOrders, FillableOrder, getOrderHistory, HistoricalOrder, getMarketTrades, MarketTrade, getMarketVolume, MarketVolume, getMarketHolders, MarketHolders } from '../src/services/orderBookApi';
import { getOutcomeColor } from '../src/utils/outcomeColors';

interface MarketTabsProps {
  market: Market;
  relatedMarkets: Market[];
  /** Live market ID from coordinator (for fetching orders) */
  liveMarketId?: string;
  /** YES token category (for order cancellation) */
  yesTokenCategory?: string;
  /** NO token category (for order cancellation) */
  noTokenCategory?: string;
}

// Constants for formatting
const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;
const MUSD_SCALE = 1000000n;

const MarketTabs: React.FC<MarketTabsProps> = ({ market, relatedMarkets, liveMarketId, yesTokenCategory, noTokenCategory }) => {
  const [activeTab, setActiveTab] = useState<'volume' | 'holders' | 'activity' | 'myorders'>('activity');
  const [filterOutcomeId, setFilterOutcomeId] = useState<string>('all');

  // Wallet and orders state
  const { isConnected, address, tokenAddress } = useWallet();
  const [myOrders, setMyOrders] = useState<FillableOrder[]>([]);
  const [historicalOrders, setHistoricalOrders] = useState<HistoricalOrder[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [ordersFilter, setOrdersFilter] = useState<'active' | 'history'>('active');

  // Activity/trades state - extended with marketId for multi-outcome filtering
  type ExtendedMarketTrade = MarketTrade & { marketId: string; recipient?: string };
  const [liveTrades, setLiveTrades] = useState<ExtendedMarketTrade[]>([]);
  const [isLoadingTrades, setIsLoadingTrades] = useState(false);

  // Volume state
  const [volumeData, setVolumeData] = useState<MarketVolume | null>(null);
  const [isLoadingVolume, setIsLoadingVolume] = useState(false);

  // Per-market volume data for multi-outcome markets
  interface PerMarketVolume {
    marketId: string;
    totalVolume: number;
    yesVolume: number;
    noVolume: number;
    tradeCount: number;
  }
  const [perMarketVolumes, setPerMarketVolumes] = useState<PerMarketVolume[]>([]);

  // Holders state
  const [holdersData, setHoldersData] = useState<MarketHolders | null>(null);
  const [isLoadingHolders, setIsLoadingHolders] = useState(false);

  // Live holders with market ID for multi-outcome filtering
  interface LiveHolderEntry {
    address: string;
    shares: number;
    side: 'yes' | 'no';
    marketId: string;
  }
  const [liveHoldersWithMarket, setLiveHoldersWithMarket] = useState<LiveHolderEntry[]>([]);

  // Order cancellation state (using user-signed cancel - no coordinator fees)
  const { cancelOrderUserSigned, isLocking: isCancelling, lockError: cancelError, lockStep: cancelStep } = useCovenantLocking();
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<FillableOrder | null>(null);

  // Combine markets to get all possible outcomes in the group
  // IMPORTANT: These must be defined before callbacks that use them
  const allMarkets = useMemo(() => {
    return [market, ...relatedMarkets].sort((a, b) => {
      if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
        return a.sortOrder - b.sortOrder;
      }
      return b.probYes - a.probYes;
    });
  }, [market, relatedMarkets]);

  // Get list of valid IDs for this group to filter out irrelevant global mock data
  const groupMarketIds = useMemo(() => allMarkets.map(m => m.id), [allMarkets]);

  // Check if this is a single market (no need for filter in that case)
  const isSingleMarket = allMarkets.length === 1;

  // For multi-outcome markets, we need all market IDs for aggregation
  const isMultiOutcome = !isSingleMarket && market.isPartOfGroup;

  // History entry type for expanded order history
  // When an order is partially filled then cancelled, we show two separate entries
  type HistoryEntryType = 'fill' | 'cancel';
  interface HistoryEntry {
    id: string;           // Unique key for React (orderId + entryType)
    orderId: string;      // Original order ID
    order: HistoricalOrder;
    entryType: HistoryEntryType;
    eventDate: Date;      // When this specific event happened
    displayAmount: string; // Amount relevant to this entry (filled or remaining)
  }

  // Show confirmation dialog
  const showCancelConfirmation = useCallback((order: FillableOrder) => {
    setOrderToCancel(order);
  }, []);

  // Handle order cancellation (after confirmation)
  const handleCancelOrder = useCallback(async (order: FillableOrder) => {
    // Close the confirmation dialog
    setOrderToCancel(null);

    // Look up the correct market for this order (may differ from current page in multi-outcome)
    const orderMarket = allMarkets.find(m => m.id === order.marketId);
    const tokenCategory = order.tokenType === 'YES'
      ? (orderMarket?.yesCategoryTxid ?? yesTokenCategory)
      : (orderMarket?.noCategoryTxid ?? noTokenCategory);
    if (!tokenCategory) {
      console.error('[MarketTabs] Cannot cancel order: token category not available');
      return;
    }

    setCancellingOrderId(order.orderId);
    const orderWalletPkh = orderMarket?.walletPublicKeyHash ?? market.walletPublicKeyHash;
    console.log('[MarketTabs] Starting user-signed cancel for order:', order.orderId, 'tokenCategory:', tokenCategory, 'orderMarketId:', order.marketId, 'walletPkh:', orderWalletPkh);
    try {
      const result = await cancelOrderUserSigned(order, tokenCategory, orderWalletPkh);
      if (result.success) {
        console.log('[MarketTabs] Order cancelled successfully:', result.txid);
        // Remove the cancelled order from the list
        setMyOrders(prev => prev.filter(o => o.orderId !== order.orderId));
      } else {
        // The actual error is stored in cancelError from the hook
        console.error('[MarketTabs] Order cancellation failed. Check lockError for details.');
      }
    } catch (err) {
      console.error('[MarketTabs] Cancel error:', err);
    } finally {
      setCancellingOrderId(null);
    }
  }, [cancelOrderUserSigned, yesTokenCategory, noTokenCategory, allMarkets, market.walletPublicKeyHash]);

  // Fetch user's active orders for this market (aggregates across all submarkets for multi-outcome)
  const fetchMyOrders = useCallback(async () => {
    console.log('[MarketTabs] fetchMyOrders called:', { liveMarketId, address, tokenAddress, isMultiOutcome, groupMarketIds });

    if (!liveMarketId || !address) {
      console.log('[MarketTabs] Missing liveMarketId or address, skipping');
      setMyOrders([]);
      return;
    }

    setIsLoadingOrders(true);
    try {
      let allUserOrders: FillableOrder[] = [];

      if (isMultiOutcome && groupMarketIds.length > 1) {
        // Multi-outcome: fetch orders for all submarkets
        console.log('[MarketTabs] Fetching fillable orders for markets:', groupMarketIds);
        const ordersPromises = groupMarketIds.map(id =>
          getFillableOrders(id).catch(() => ({ fillableOrders: [] as FillableOrder[] }))
        );
        const allResponses = await Promise.all(ordersPromises);

        // Flatten and filter to user's orders
        for (const response of allResponses) {
          const userOrders = response.fillableOrders.filter(
            o => o.maker === address || o.maker === tokenAddress
          );
          allUserOrders.push(...userOrders);
        }

        console.log('[MarketTabs] User active orders (aggregated):', allUserOrders.length);
      } else {
        // Single market: use original logic
        console.log('[MarketTabs] Fetching fillable orders for market:', liveMarketId);
        const response = await getFillableOrders(liveMarketId);
        console.log('[MarketTabs] Total fillable orders:', response.fillableOrders.length);

        allUserOrders = response.fillableOrders.filter(
          o => o.maker === address || o.maker === tokenAddress
        );
        console.log('[MarketTabs] User active orders:', allUserOrders.length);
      }

      setMyOrders(allUserOrders);
    } catch (err) {
      console.error('[MarketTabs] Failed to fetch orders:', err);
      setMyOrders([]);
    } finally {
      setIsLoadingOrders(false);
    }
  }, [liveMarketId, address, tokenAddress, isMultiOutcome, groupMarketIds]);

  // Fetch user's historical orders for this market (aggregates across all submarkets for multi-outcome)
  const fetchHistoricalOrders = useCallback(async () => {
    if (!liveMarketId || !address) {
      setHistoricalOrders([]);
      return;
    }

    setIsLoadingOrders(true);
    try {
      let allHistoricalOrders: HistoricalOrder[] = [];

      if (isMultiOutcome && groupMarketIds.length > 1) {
        // Multi-outcome: fetch history for all submarkets
        console.log('[MarketTabs] Fetching historical orders for markets:', groupMarketIds);
        const historyPromises = groupMarketIds.map(id =>
          getOrderHistory(address, { marketId: id }).catch(() => [] as HistoricalOrder[])
        );
        const allHistories = await Promise.all(historyPromises);

        // Flatten and sort by createdAt
        allHistoricalOrders = allHistories
          .flat()
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        console.log('[MarketTabs] Historical orders (aggregated):', allHistoricalOrders.length);
      } else {
        // Single market: use original logic
        console.log('[MarketTabs] Fetching historical orders for market:', liveMarketId);
        allHistoricalOrders = await getOrderHistory(address, { marketId: liveMarketId });
        console.log('[MarketTabs] Historical orders:', allHistoricalOrders.length);
      }

      setHistoricalOrders(allHistoricalOrders);
    } catch (err) {
      console.error('[MarketTabs] Failed to fetch historical orders:', err);
      setHistoricalOrders([]);
    } finally {
      setIsLoadingOrders(false);
    }
  }, [liveMarketId, address, isMultiOutcome, groupMarketIds]);

  // Fetch market trades for Activity tab (aggregates across all submarkets for multi-outcome)
  const fetchTrades = useCallback(async () => {
    if (!liveMarketId) {
      setLiveTrades([]);
      return;
    }

    setIsLoadingTrades(true);
    try {
      if (isMultiOutcome && groupMarketIds.length > 1) {
        // Multi-outcome: fetch trades for all submarkets and tag with marketId
        console.log('[MarketTabs] Fetching aggregated trades for markets:', groupMarketIds);
        const tradePromises = groupMarketIds.map(async (id) => {
          const trades = await getMarketTrades(id, 50).catch(() => [] as MarketTrade[]);
          // Tag each trade with its market ID
          return trades.map(t => ({ ...t, marketId: id }));
        });
        const allTradesArrays = await Promise.all(tradePromises);

        // Flatten and sort by createdAt (most recent first)
        const allTrades = allTradesArrays
          .flat()
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 100); // Limit to 100 total

        console.log('[MarketTabs] Aggregated trades fetched:', allTrades.length);
        setLiveTrades(allTrades as ExtendedMarketTrade[]);
      } else {
        // Single market: tag with liveMarketId
        console.log('[MarketTabs] Fetching trades for market:', liveMarketId);
        const trades = await getMarketTrades(liveMarketId, 50);
        const taggedTrades = trades.map(t => ({ ...t, marketId: liveMarketId }));
        console.log('[MarketTabs] Trades fetched:', taggedTrades.length);
        setLiveTrades(taggedTrades as ExtendedMarketTrade[]);
      }
    } catch (err) {
      console.error('[MarketTabs] Failed to fetch trades:', err);
      setLiveTrades([]);
    } finally {
      setIsLoadingTrades(false);
    }
  }, [liveMarketId, isMultiOutcome, groupMarketIds]);

  // Fetch volume data for Volume tab
  // For multi-outcome markets, keeps per-market breakdown in addition to aggregate
  const fetchVolumeData = useCallback(async () => {
    if (!liveMarketId) {
      setVolumeData(null);
      setPerMarketVolumes([]);
      return;
    }

    setIsLoadingVolume(true);
    try {
      if (isMultiOutcome && groupMarketIds.length > 1) {
        // Multi-outcome: fetch volume for all submarkets
        console.log('[MarketTabs] Fetching volume for markets (with per-market breakdown):', groupMarketIds);
        const volumePromises = groupMarketIds.map(id =>
          getMarketVolume(id).catch(() => ({
            totalVolume: 0,
            yesVolume: 0,
            noVolume: 0,
            tradeCount: 0,
          } as MarketVolume))
        );
        const allVolumes = await Promise.all(volumePromises);

        // Aggregate all volumes for total display
        const aggregatedVolume: MarketVolume = {
          totalVolume: allVolumes.reduce((sum, v) => sum + v.totalVolume, 0),
          yesVolume: allVolumes.reduce((sum, v) => sum + v.yesVolume, 0),
          noVolume: allVolumes.reduce((sum, v) => sum + v.noVolume, 0),
          tradeCount: allVolumes.reduce((sum, v) => sum + v.tradeCount, 0),
        };

        // Keep per-market breakdown for "Volume by Outcome" section
        const perMarketData: PerMarketVolume[] = allVolumes.map((v, i) => ({
          marketId: groupMarketIds[i],
          ...v
        }));

        console.log('[MarketTabs] Aggregated volume:', aggregatedVolume);
        console.log('[MarketTabs] Per-market volumes:', perMarketData);
        setVolumeData(aggregatedVolume);
        setPerMarketVolumes(perMarketData);
      } else {
        // Single market: use original logic
        console.log('[MarketTabs] Fetching volume for market:', liveMarketId);
        const volume = await getMarketVolume(liveMarketId);
        console.log('[MarketTabs] Volume fetched:', volume);
        setVolumeData(volume);
        setPerMarketVolumes([]);
      }
    } catch (err) {
      console.error('[MarketTabs] Failed to fetch volume:', err);
      setVolumeData(null);
      setPerMarketVolumes([]);
    } finally {
      setIsLoadingVolume(false);
    }
  }, [liveMarketId, isMultiOutcome, groupMarketIds]);

  // Fetch holders data for Top Holders tab
  // For multi-outcome markets, keeps per-market breakdown (doesn't aggregate)
  const fetchHoldersData = useCallback(async () => {
    if (!liveMarketId) {
      setHoldersData(null);
      setLiveHoldersWithMarket([]);
      return;
    }

    setIsLoadingHolders(true);
    try {
      if (isMultiOutcome && groupMarketIds.length > 1) {
        // Multi-outcome: fetch holders for all submarkets and keep per-market breakdown
        console.log('[MarketTabs] Fetching holders for markets (with per-market breakdown):', groupMarketIds);
        const holdersPromises = groupMarketIds.map(id =>
          getMarketHolders(id, 10).catch(() => ({
            yesHolders: [],
            noHolders: [],
          } as MarketHolders))
        );
        const allHolders = await Promise.all(holdersPromises);

        // Build per-market holder entries (not aggregated)
        const entries: LiveHolderEntry[] = [];
        for (let i = 0; i < allHolders.length; i++) {
          const marketId = groupMarketIds[i];
          for (const h of allHolders[i].yesHolders) {
            entries.push({ address: h.address, shares: h.shares, side: 'yes', marketId });
          }
          for (const h of allHolders[i].noHolders) {
            entries.push({ address: h.address, shares: h.shares, side: 'no', marketId });
          }
        }

        console.log('[MarketTabs] Holders with market breakdown:', entries.length, 'entries');
        setLiveHoldersWithMarket(entries);
        // Clear holdersData since we're using liveHoldersWithMarket for multi-outcome
        setHoldersData(null);
      } else {
        // Single market: use original logic
        console.log('[MarketTabs] Fetching holders for market:', liveMarketId);
        const holders = await getMarketHolders(liveMarketId, 10);
        console.log('[MarketTabs] Holders fetched:', holders);
        setHoldersData(holders);
        setLiveHoldersWithMarket([]);
      }
    } catch (err) {
      console.error('[MarketTabs] Failed to fetch holders:', err);
      setHoldersData(null);
      setLiveHoldersWithMarket([]);
    } finally {
      setIsLoadingHolders(false);
    }
  }, [liveMarketId, isMultiOutcome, groupMarketIds]);

  // Fetch orders when tab is active or market/filter changes
  useEffect(() => {
    if (activeTab === 'myorders' && isConnected) {
      if (ordersFilter === 'active') {
        fetchMyOrders();
        // Refresh every 10 seconds while tab is active
        const interval = setInterval(fetchMyOrders, 10000);
        return () => clearInterval(interval);
      } else {
        fetchHistoricalOrders();
        // Refresh every 30 seconds for history (less frequent)
        const interval = setInterval(fetchHistoricalOrders, 30000);
        return () => clearInterval(interval);
      }
    }
  }, [activeTab, isConnected, ordersFilter, fetchMyOrders, fetchHistoricalOrders]);

  // Fetch trades when Activity tab is active
  useEffect(() => {
    if (activeTab === 'activity' && liveMarketId) {
      fetchTrades();
      // Refresh every 15 seconds while tab is active
      const interval = setInterval(fetchTrades, 15000);
      return () => clearInterval(interval);
    }
  }, [activeTab, liveMarketId, fetchTrades]);

  // Fetch volume when Volume tab is active
  useEffect(() => {
    if (activeTab === 'volume' && liveMarketId) {
      fetchVolumeData();
      // Refresh every 30 seconds while tab is active
      const interval = setInterval(fetchVolumeData, 30000);
      return () => clearInterval(interval);
    }
  }, [activeTab, liveMarketId, fetchVolumeData]);

  // Fetch holders when Top Holders tab is active
  useEffect(() => {
    if (activeTab === 'holders' && liveMarketId) {
      fetchHoldersData();
      // Refresh every 30 seconds while tab is active
      const interval = setInterval(fetchHoldersData, 30000);
      return () => clearInterval(interval);
    }
  }, [activeTab, liveMarketId, fetchHoldersData]);

  // Format helpers
  const formatTokenAmount = (amount: string): string => {
    const value = Number(BigInt(amount)) / Number(TOKEN_SCALE);
    return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  };

  const formatPrice = (price: string): string => {
    const value = Number(BigInt(price)) / Number(PRICE_SCALE);
    return `$${value.toFixed(2)}`;
  };

  const formatMusd = (amount: string): string => {
    const value = Number(BigInt(amount)) / Number(MUSD_SCALE);
    return `${value.toFixed(2)} MUSD`;
  };

  // Format timestamp to "time ago" string
  const formatTimeAgo = (timestamp: number): string => {
    const now = Date.now();
    const diff = now - timestamp;
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (days > 0) return `${days}d`;
    if (hours > 0) return `${hours}h`;
    if (minutes > 0) return `${minutes}m`;
    return 'now';
  };

  // Format address to shortened form
  const formatAddress = (addr: string): string => {
    if (!addr) return 'Unknown';
    if (addr.length <= 12) return addr;
    return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
  };

  // Filter Logic: 
  // 1. Must belong to the current market group (prevent "Unknown" labels from other markets)
  // 2. Must match the specific filter if selected
  const filteredHolders = MOCK_HOLDERS.filter(h => {
    const belongsToGroup = groupMarketIds.includes(h.marketId);
    if (!belongsToGroup) return false;
    return filterOutcomeId === 'all' || h.marketId === filterOutcomeId;
  });

  const filteredTrades = MOCK_TRADES.filter(t => {
    const belongsToGroup = groupMarketIds.includes(t.marketId);
    if (!belongsToGroup) return false;
    return filterOutcomeId === 'all' || t.marketId === filterOutcomeId;
  });

  // Filter live trades by outcome for multi-outcome markets
  const filteredLiveTrades = useMemo(() => {
    if (filterOutcomeId === 'all') return liveTrades;
    return liveTrades.filter(t => t.marketId === filterOutcomeId);
  }, [liveTrades, filterOutcomeId]);

  // Filter my orders by outcome for multi-outcome markets
  const filteredMyOrders = useMemo(() => {
    if (filterOutcomeId === 'all') return myOrders;
    return myOrders.filter(o => o.marketId === filterOutcomeId);
  }, [myOrders, filterOutcomeId]);

  // Filter historical orders by outcome for multi-outcome markets
  const filteredHistoricalOrders = useMemo(() => {
    if (filterOutcomeId === 'all') return historicalOrders;
    return historicalOrders.filter(o => o.marketId === filterOutcomeId);
  }, [historicalOrders, filterOutcomeId]);

  // Filter live holders by outcome for multi-outcome markets
  const filteredLiveHolders = useMemo(() => {
    const filtered = filterOutcomeId === 'all'
      ? liveHoldersWithMarket
      : liveHoldersWithMarket.filter(h => h.marketId === filterOutcomeId);
    // Sort by shares descending
    return [...filtered].sort((a, b) => b.shares - a.shares);
  }, [liveHoldersWithMarket, filterOutcomeId]);

  // Filter history entries by outcome (derived from filteredHistoricalOrders)
  const filteredHistoryEntries = useMemo((): HistoryEntry[] => {
    const orders = filterOutcomeId === 'all' ? historicalOrders : historicalOrders.filter(o => o.marketId === filterOutcomeId);
    const entries: HistoryEntry[] = [];

    for (const order of orders) {
      const filledAmount = BigInt(order.filledAmount);
      const totalAmount = BigInt(order.amount);
      const wasCancelledWithFill = order.status === 'cancelled' && filledAmount > 0n;

      if (wasCancelledWithFill) {
        if (order.lastFilledAt) {
          entries.push({
            id: `${order.id}-fill`,
            orderId: order.id,
            order,
            entryType: 'fill',
            eventDate: new Date(order.lastFilledAt),
            displayAmount: order.filledAmount,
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
        });
      }
    }

    entries.sort((a, b) => b.eventDate.getTime() - a.eventDate.getTime());
    return entries;
  }, [historicalOrders, filterOutcomeId]);

  // Helper to get outcome label from ID
  const getOutcomeLabel = (marketId: string) => {
    const m = allMarkets.find(am => am.id === marketId);
    return m ? (m.outcomeLabel || m.question) : 'Unknown';
  };

  const FilterBar = () => (
    <div className="flex items-center gap-2 p-4 bg-slate-800/20 border-b border-slate-700/50 overflow-x-auto">
      <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider mr-2">Filter:</span>
      <button
        onClick={() => setFilterOutcomeId('all')}
        className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
          filterOutcomeId === 'all' 
            ? 'bg-slate-700 text-white' 
            : 'bg-slate-800 text-slate-400 hover:text-white'
        }`}
      >
        All
      </button>
      {allMarkets.map(m => (
        <button
          key={m.id}
          onClick={() => setFilterOutcomeId(m.id)}
          className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
            filterOutcomeId === m.id
              ? 'bg-slate-700 text-white' 
              : 'bg-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          {m.outcomeLabel || m.question}
        </button>
      ))}
    </div>
  );

  return (
    <div className="bg-market-card border border-slate-700 rounded-xl overflow-hidden mt-6">
      {/* Tabs Header */}
      <div className="flex border-b border-slate-700">
        <button
          onClick={() => setActiveTab('activity')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'activity'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <Activity size={16} /> Activity
        </button>
        <button
          onClick={() => setActiveTab('holders')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'holders'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <Users size={16} /> Top Holders
        </button>
        <button
          onClick={() => setActiveTab('volume')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'volume'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <BarChart3 size={16} /> Volume
        </button>
        {isConnected && (
          <button
            onClick={() => setActiveTab('myorders')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
              activeTab === 'myorders'
                ? 'border-bch-green text-white bg-slate-800/50'
                : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
            }`}
          >
            <ClipboardList size={16} /> My Orders
            {myOrders.length > 0 && (
              <span className="bg-bch-green text-white text-[10px] px-1.5 py-0.5 rounded-full">
                {myOrders.length}
              </span>
            )}
          </button>
        )}
        {/* Comments tab - commented out for now
        <button
          onClick={() => setActiveTab('comments')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'comments'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <MessageSquare size={16} /> Comments
        </button>
        */}
      </div>

      {/* Tab Content */}
      <div className="p-0">
        
        {/* VOLUME */}
        {activeTab === 'volume' && (
          <div className="p-6">
            {/* Loading state */}
            {liveMarketId && isLoadingVolume && !volumeData && (
              <div className="p-8 text-center">
                <Loader2 size={24} className="mx-auto text-slate-500 animate-spin mb-2" />
                <p className="text-sm text-slate-500">Loading volume data...</p>
              </div>
            )}

            {/* Live volume data */}
            {liveMarketId && volumeData && (
              <>
                {/* Total Volume */}
                <div className="mb-6">
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
                    Total Volume
                  </div>
                  <div className="text-3xl font-bold text-white">
                    ${volumeData.totalVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-lg text-slate-400">MUSD</span>
                  </div>
                  <div className="text-sm text-slate-500 mt-1">
                    {volumeData.tradeCount} trades since market creation
                  </div>
                </div>

                {/* Volume by YES/NO */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* YES Volume */}
                  <div className="bg-emerald-900/10 border border-emerald-800/30 rounded-xl p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-3 h-3 rounded-full bg-market-yes"></div>
                      <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">YES Volume</span>
                    </div>
                    <div className="text-2xl font-bold text-market-yes mb-2">
                      ${volumeData.yesVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm text-slate-400">MUSD</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {volumeData.totalVolume > 0 ? ((volumeData.yesVolume / volumeData.totalVolume) * 100).toFixed(1) : '0.0'}% of total volume
                    </div>
                  </div>

                  {/* NO Volume */}
                  <div className="bg-rose-900/10 border border-rose-800/30 rounded-xl p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-3 h-3 rounded-full bg-market-no"></div>
                      <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">NO Volume</span>
                    </div>
                    <div className="text-2xl font-bold text-market-no mb-2">
                      ${volumeData.noVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-sm text-slate-400">MUSD</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {volumeData.totalVolume > 0 ? ((volumeData.noVolume / volumeData.totalVolume) * 100).toFixed(1) : '0.0'}% of total volume
                    </div>
                  </div>
                </div>

                {/* Volume by Market (for multi-outcome markets) */}
                {isMultiOutcome && perMarketVolumes.length > 0 && (
                  <div className="mt-6">
                    <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">
                      Volume by Outcome
                    </div>
                    <div className="space-y-4">
                      {perMarketVolumes.map((vol) => {
                        const m = allMarkets.find(mk => mk.id === vol.marketId);
                        const outcomeIndex = allMarkets.findIndex(mk => mk.id === vol.marketId);
                        const outcomeColor = getOutcomeColor(outcomeIndex, m?.outcomeLabel);
                        const pct = volumeData && volumeData.totalVolume > 0
                          ? (vol.totalVolume / volumeData.totalVolume) * 100
                          : 0;
                        return (
                          <div key={vol.marketId} className="bg-slate-800/30 rounded-lg p-4">
                            {/* Header with outcome name and total */}
                            <div className="flex justify-between items-center mb-3">
                              <div className="flex items-center gap-2">
                                <div
                                  className="w-3 h-3 rounded-full"
                                  style={{ backgroundColor: outcomeColor }}
                                ></div>
                                <span className="text-sm font-semibold text-slate-200">
                                  {m?.outcomeLabel || m?.question || 'Unknown'}
                                </span>
                              </div>
                              <span className="text-sm font-mono text-white">
                                ${vol.totalVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MUSD
                              </span>
                            </div>

                            {/* YES/NO Volume breakdown */}
                            <div className="grid grid-cols-2 gap-3 mb-3">
                              <div className="bg-emerald-900/20 rounded-lg px-3 py-2">
                                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">YES</div>
                                <div className="text-sm font-bold text-market-yes">
                                  ${vol.yesVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {vol.totalVolume > 0 ? ((vol.yesVolume / vol.totalVolume) * 100).toFixed(0) : '0'}%
                                </div>
                              </div>
                              <div className="bg-rose-900/20 rounded-lg px-3 py-2">
                                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">NO</div>
                                <div className="text-sm font-bold text-market-no">
                                  ${vol.noVolume.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {vol.totalVolume > 0 ? ((vol.noVolume / vol.totalVolume) * 100).toFixed(0) : '0'}%
                                </div>
                              </div>
                            </div>

                            {/* Progress bar */}
                            <div className="w-full bg-slate-700 rounded-full h-1.5">
                              <div
                                className="h-1.5 rounded-full transition-all"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: outcomeColor
                                }}
                              ></div>
                            </div>
                            <div className="text-[10px] text-slate-500 mt-1">
                              {pct.toFixed(1)}% of total volume
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Empty state when no volume yet */}
                {volumeData.tradeCount === 0 && (
                  <div className="mt-6 p-6 bg-slate-800/30 rounded-xl text-center">
                    <BarChart3 size={32} className="mx-auto text-slate-600 mb-3" />
                    <p className="text-sm text-slate-400 mb-1">No trades yet</p>
                    <p className="text-xs text-slate-500">
                      Be the first to trade on this market!
                    </p>
                  </div>
                )}
              </>
            )}

            {/* Mock volume data (fallback when no liveMarketId) */}
            {!liveMarketId && (
              <>
                {/* Total Volume */}
                <div className="mb-6">
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
                    Total Volume
                  </div>
                  <div className="text-3xl font-bold text-white">
                    {allMarkets.reduce((sum, m) => sum + m.volume, 0).toLocaleString()} <span className="text-lg text-slate-400">MUSD</span>
                  </div>
                </div>

                {/* Volume by Outcome */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* YES Volume */}
                  <div className="bg-emerald-900/10 border border-emerald-800/30 rounded-xl p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-3 h-3 rounded-full bg-market-yes"></div>
                      <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">YES Volume</span>
                    </div>
                    <div className="text-2xl font-bold text-market-yes mb-2">
                      {Math.round(allMarkets.reduce((sum, m) => sum + m.volume * m.probYes, 0)).toLocaleString()} <span className="text-sm text-slate-400">MUSD</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {((allMarkets.reduce((sum, m) => sum + m.volume * m.probYes, 0) / allMarkets.reduce((sum, m) => sum + m.volume, 0)) * 100).toFixed(1)}% of total volume
                    </div>
                  </div>

                  {/* NO Volume */}
                  <div className="bg-rose-900/10 border border-rose-800/30 rounded-xl p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="w-3 h-3 rounded-full bg-market-no"></div>
                      <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">NO Volume</span>
                    </div>
                    <div className="text-2xl font-bold text-market-no mb-2">
                      {Math.round(allMarkets.reduce((sum, m) => sum + m.volume * m.probNo, 0)).toLocaleString()} <span className="text-sm text-slate-400">MUSD</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {((allMarkets.reduce((sum, m) => sum + m.volume * m.probNo, 0) / allMarkets.reduce((sum, m) => sum + m.volume, 0)) * 100).toFixed(1)}% of total volume
                    </div>
                  </div>
                </div>

                {/* Volume by Market (for multi-outcome markets) */}
                {!isSingleMarket && (
                  <div className="mt-6">
                    <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">
                      Volume by Outcome
                    </div>
                    <div className="space-y-4">
                      {allMarkets.map((m) => {
                        const totalVol = allMarkets.reduce((sum, mk) => sum + mk.volume, 0);
                        const pct = (m.volume / totalVol) * 100;
                        const yesVol = Math.round(m.volume * m.probYes);
                        const noVol = Math.round(m.volume * m.probNo);
                        return (
                          <div key={m.id} className="bg-slate-800/30 rounded-lg p-4">
                            {/* Header with outcome name and total */}
                            <div className="flex justify-between items-center mb-3">
                              <div className="flex items-center gap-2">
                                <div
                                  className="w-3 h-3 rounded-full"
                                  style={{ backgroundColor: m.color || '#10B981' }}
                                ></div>
                                <span className="text-sm font-semibold text-slate-200">
                                  {m.outcomeLabel || m.question}
                                </span>
                              </div>
                              <span className="text-sm font-mono text-white">
                                {m.volume.toLocaleString()} MUSD
                              </span>
                            </div>

                            {/* YES/NO Volume breakdown */}
                            <div className="grid grid-cols-2 gap-3 mb-3">
                              <div className="bg-emerald-900/20 rounded-lg px-3 py-2">
                                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">YES</div>
                                <div className="text-sm font-bold text-market-yes">{yesVol.toLocaleString()}</div>
                                <div className="text-[10px] text-slate-500">{(m.probYes * 100).toFixed(0)}%</div>
                              </div>
                              <div className="bg-rose-900/20 rounded-lg px-3 py-2">
                                <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">NO</div>
                                <div className="text-sm font-bold text-market-no">{noVol.toLocaleString()}</div>
                                <div className="text-[10px] text-slate-500">{(m.probNo * 100).toFixed(0)}%</div>
                              </div>
                            </div>

                            {/* Progress bar */}
                            <div className="w-full bg-slate-700 rounded-full h-1.5">
                              <div
                                className="h-1.5 rounded-full transition-all"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: m.color || '#10B981'
                                }}
                              ></div>
                            </div>
                            <div className="text-[10px] text-slate-500 mt-1">
                              {pct.toFixed(1)}% of total volume
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TOP HOLDERS */}
        {activeTab === 'holders' && (
          <div>
            {/* Loading state */}
            {liveMarketId && isLoadingHolders && !holdersData && liveHoldersWithMarket.length === 0 && (
              <div className="p-8 text-center">
                <Loader2 size={24} className="mx-auto text-slate-500 animate-spin mb-2" />
                <p className="text-sm text-slate-500">Loading holders data...</p>
              </div>
            )}

            {/* Live holders data - Multi-outcome markets (with per-market breakdown) */}
            {liveMarketId && isMultiOutcome && liveHoldersWithMarket.length > 0 && (
              <>
                <FilterBar />
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-700">
                  {/* YES Holders */}
                  <div>
                    <div className="px-4 py-3 border-b border-slate-700 bg-emerald-900/10 text-xs font-bold text-market-yes uppercase tracking-wider">
                      Yes Holders
                    </div>
                    <div className="divide-y divide-slate-700/50">
                      {filteredLiveHolders.filter(h => h.side === 'yes').length > 0 ? (
                        filteredLiveHolders.filter(h => h.side === 'yes').map((holder, idx) => (
                          <div key={`${holder.marketId}-${holder.address}-${idx}`} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                            <div className="flex items-center gap-3">
                              <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-emerald-400 to-teal-500"></div>
                              <div className="flex flex-col">
                                <span className="text-sm text-slate-200 font-medium" title={holder.address}>
                                  {formatAddress(holder.address)}
                                </span>
                                <span className="text-[10px] font-medium text-slate-400 bg-slate-800 border border-slate-700 px-1.5 py-0.5 rounded w-fit mt-1">
                                  {getOutcomeLabel(holder.marketId)}
                                </span>
                              </div>
                            </div>
                            <span className="text-sm text-market-yes font-mono">{holder.shares.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                          </div>
                        ))
                      ) : (
                        <div className="p-4 text-center text-xs text-slate-500">
                          {filterOutcomeId !== 'all' ? 'No YES holders for this outcome' : 'No YES holders yet'}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* NO Holders */}
                  <div>
                    <div className="px-4 py-3 border-b border-slate-700 bg-rose-900/10 text-xs font-bold text-market-no uppercase tracking-wider">
                      No Holders
                    </div>
                    <div className="divide-y divide-slate-700/50">
                      {filteredLiveHolders.filter(h => h.side === 'no').length > 0 ? (
                        filteredLiveHolders.filter(h => h.side === 'no').map((holder, idx) => (
                          <div key={`${holder.marketId}-${holder.address}-${idx}`} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                            <div className="flex items-center gap-3">
                              <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-orange-400 to-rose-500"></div>
                              <div className="flex flex-col">
                                <span className="text-sm text-slate-200 font-medium" title={holder.address}>
                                  {formatAddress(holder.address)}
                                </span>
                                <span className="text-[10px] font-medium text-slate-400 bg-slate-800 border border-slate-700 px-1.5 py-0.5 rounded w-fit mt-1">
                                  {getOutcomeLabel(holder.marketId)}
                                </span>
                              </div>
                            </div>
                            <span className="text-sm text-market-no font-mono">{holder.shares.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                          </div>
                        ))
                      ) : (
                        <div className="p-4 text-center text-xs text-slate-500">
                          {filterOutcomeId !== 'all' ? 'No NO holders for this outcome' : 'No NO holders yet'}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Live holders data - Single market */}
            {liveMarketId && !isMultiOutcome && holdersData && (
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-700">
                {/* YES Holders */}
                <div>
                  <div className="px-4 py-3 border-b border-slate-700 bg-emerald-900/10 text-xs font-bold text-market-yes uppercase tracking-wider">
                    Yes Holders
                  </div>
                  <div className="divide-y divide-slate-700/50">
                    {holdersData.yesHolders.length > 0 ? (
                      holdersData.yesHolders.map((holder, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                          <div className="flex items-center gap-3">
                            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-emerald-400 to-teal-500"></div>
                            <span className="text-sm text-slate-200 font-medium" title={holder.address}>
                              {formatAddress(holder.address)}
                            </span>
                          </div>
                          <span className="text-sm text-market-yes font-mono">{holder.shares.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                        </div>
                      ))
                    ) : (
                      <div className="p-4 text-center text-xs text-slate-500">No YES holders yet</div>
                    )}
                  </div>
                </div>

                {/* NO Holders */}
                <div>
                  <div className="px-4 py-3 border-b border-slate-700 bg-rose-900/10 text-xs font-bold text-market-no uppercase tracking-wider">
                    No Holders
                  </div>
                  <div className="divide-y divide-slate-700/50">
                    {holdersData.noHolders.length > 0 ? (
                      holdersData.noHolders.map((holder, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                          <div className="flex items-center gap-3">
                            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-orange-400 to-rose-500"></div>
                            <span className="text-sm text-slate-200 font-medium" title={holder.address}>
                              {formatAddress(holder.address)}
                            </span>
                          </div>
                          <span className="text-sm text-market-no font-mono">{holder.shares.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                        </div>
                      ))
                    ) : (
                      <div className="p-4 text-center text-xs text-slate-500">No NO holders yet</div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Empty state for live market with no holders */}
            {liveMarketId && !isLoadingHolders && (
              (isMultiOutcome && liveHoldersWithMarket.length === 0) ||
              (!isMultiOutcome && holdersData && holdersData.yesHolders.length === 0 && holdersData.noHolders.length === 0)
            ) && (
              <div className="p-8 text-center">
                <Users size={32} className="mx-auto text-slate-600 mb-3" />
                <p className="text-sm text-slate-400 mb-1">No token holders yet</p>
                <p className="text-xs text-slate-500">
                  Be the first to trade on this market!
                </p>
              </div>
            )}

            {/* Mock holders data (fallback when no liveMarketId) */}
            {!liveMarketId && (
              <>
                {!isSingleMarket && <FilterBar />}
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-700">
                  {/* YES Holders */}
                  <div>
                    <div className="px-4 py-3 border-b border-slate-700 bg-emerald-900/10 text-xs font-bold text-market-yes uppercase tracking-wider">
                      Yes Holders
                    </div>
                    <div className="divide-y divide-slate-700/50">
                      {filteredHolders.filter(h => h.side === OutcomeType.YES).map((holder, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                          <div className="flex items-center gap-3">
                            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-emerald-400 to-teal-500"></div>
                            <div className="flex flex-col">
                              <span className="text-sm text-slate-200 font-medium">{holder.user}</span>
                              {!isSingleMarket && (
                                <span className="text-[10px] font-medium text-slate-400 bg-slate-800 border border-slate-700 px-1.5 py-0.5 rounded w-fit mt-1">
                                  {getOutcomeLabel(holder.marketId)}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="text-sm text-market-yes font-mono">{holder.shares.toLocaleString()}</span>
                        </div>
                      ))}
                      {filteredHolders.filter(h => h.side === OutcomeType.YES).length === 0 && (
                        <div className="p-4 text-center text-xs text-slate-500">No holders found.</div>
                      )}
                    </div>
                  </div>

                  {/* NO Holders */}
                  <div>
                    <div className="px-4 py-3 border-b border-slate-700 bg-rose-900/10 text-xs font-bold text-market-no uppercase tracking-wider">
                      No Holders
                    </div>
                    <div className="divide-y divide-slate-700/50">
                      {filteredHolders.filter(h => h.side === OutcomeType.NO).map((holder, idx) => (
                        <div key={idx} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                          <div className="flex items-center gap-3">
                            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-orange-400 to-rose-500"></div>
                            <div className="flex flex-col">
                              <span className="text-sm text-slate-200 font-medium">{holder.user}</span>
                              {!isSingleMarket && (
                                <span className="text-[10px] font-medium text-slate-400 bg-slate-800 border border-slate-700 px-1.5 py-0.5 rounded w-fit mt-1">
                                  {getOutcomeLabel(holder.marketId)}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="text-sm text-market-no font-mono">{holder.shares.toLocaleString()}</span>
                        </div>
                      ))}
                      {filteredHolders.filter(h => h.side === OutcomeType.NO).length === 0 && (
                        <div className="p-4 text-center text-xs text-slate-500">No holders found.</div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ACTIVITY / RECENT TRADES */}
        {activeTab === 'activity' && (
          <div>
            {/* Show filter bar for multi-outcome markets (both live and mock) */}
            {isMultiOutcome && <FilterBar />}
            {!isSingleMarket && !isMultiOutcome && !liveMarketId && <FilterBar />}
            <div className="divide-y divide-slate-700/50">
               {/* Grid columns: 7 for multi-market (with Bet column), 6 for single-market */}
               <div className={`grid px-4 py-2 text-xs text-slate-500 uppercase font-semibold bg-slate-800/30 ${isSingleMarket ? 'grid-cols-6' : 'grid-cols-7'}`}>
                 <span className="col-span-1">User</span>
                 {!isSingleMarket && <span className="col-span-1">Bet</span>}
                 <span className="col-span-1">Side</span>
                 <span className="col-span-1 text-right">Shares</span>
                 <span className="col-span-1 text-right">Price</span>
                 <span className="col-span-1 text-right">Total</span>
                 <span className="col-span-1 text-right">Time</span>
               </div>

               {/* Loading state */}
               {isLoadingTrades && filteredLiveTrades.length === 0 && (
                 <div className="p-8 text-center">
                   <Loader2 size={24} className="mx-auto text-slate-500 animate-spin mb-2" />
                   <p className="text-sm text-slate-500">Loading activity...</p>
                 </div>
               )}

               {/* Live trades from database */}
               {liveMarketId && filteredLiveTrades.map((trade) => {
                 const tokenType = trade.side.toUpperCase();
                 const isYes = tokenType === 'YES';
                 // API returns human-readable values (price: 0.55, amount: 10)
                 const priceInDollars = trade.price;
                 const tokenAmount = trade.amount;
                 const totalValue = priceInDollars * tokenAmount;

                 return (
                   <div key={`${trade.marketId}-${trade.id}`} className={`grid px-4 py-3 items-center hover:bg-slate-800/30 ${isSingleMarket ? 'grid-cols-6' : 'grid-cols-7'}`}>
                     {/* User (recipient who received tokens) */}
                     <div className="flex items-center gap-2 col-span-1">
                       <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-slate-500 to-slate-600"></div>
                       <span className="text-sm text-slate-200 truncate" title={trade.recipient || trade.maker}>
                         {formatAddress(trade.recipient || trade.maker)}
                       </span>
                     </div>

                     {/* Bet (Market/Outcome Label) - only for multi-outcome */}
                     {!isSingleMarket && (
                       <div className="col-span-1">
                         <span className="text-sm text-slate-300 font-medium truncate" title={getOutcomeLabel(trade.marketId)}>
                           {getOutcomeLabel(trade.marketId)}
                         </span>
                       </div>
                     )}

                     {/* Side (Token Type) */}
                     <div className="col-span-1">
                       <span className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded font-bold shadow-sm ${
                         isYes
                           ? 'bg-market-yes text-white'
                           : 'bg-market-no text-white'
                       }`}>
                         {tokenType}
                       </span>
                     </div>

                     {/* Amount (Shares) */}
                     <div className="col-span-1 text-right font-mono text-sm text-slate-300">
                       {tokenAmount.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                     </div>

                     {/* Price */}
                     <div className="col-span-1 text-right font-mono text-sm text-slate-200">
                        ${priceInDollars.toFixed(2)}
                     </div>

                     {/* Total Value */}
                     <div className="col-span-1 text-right font-mono text-sm text-white">
                        ${totalValue.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                     </div>

                     {/* Time */}
                     <div className="col-span-1 text-right text-xs text-slate-500 flex items-center justify-end gap-1">
                        {formatTimeAgo(trade.createdAt)}
                        {trade.txHash && (
                          <button
                            onClick={() => window.open(`https://chipnet.chaingraph.cash/tx/${trade.txHash}`, '_blank')}
                            className="p-1 text-slate-500 hover:text-bch-green transition-colors"
                            title="View on explorer"
                          >
                            <ExternalLink size={12} />
                          </button>
                        )}
                     </div>
                   </div>
                 );
               })}

               {/* Mock trades fallback (when no liveMarketId) */}
               {!liveMarketId && filteredTrades.map((trade) => (
                 <div key={trade.id} className={`grid px-4 py-3 items-center hover:bg-slate-800/30 ${isSingleMarket ? 'grid-cols-6' : 'grid-cols-7'}`}>
                   {/* User */}
                   <div className="flex items-center gap-2 col-span-1">
                     <div className="w-6 h-6 rounded-full bg-slate-700"></div>
                     <span className="text-sm text-slate-200 truncate">{trade.user}</span>
                   </div>

                   {/* Bet (Market Label) - Only show for multi-market */}
                   {!isSingleMarket && (
                     <div className="col-span-1">
                        <span className="text-sm text-slate-300 font-medium">
                          {getOutcomeLabel(trade.marketId)}
                        </span>
                     </div>
                   )}

                   {/* Side */}
                   <div className="col-span-1">
                     <span className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded font-bold shadow-sm ${
                       trade.outcome === OutcomeType.YES
                         ? 'bg-market-yes text-white'
                         : 'bg-market-no text-white'
                     }`}>
                       {trade.type} {trade.outcome}
                     </span>
                   </div>

                   {/* Amount (Shares) */}
                   <div className="col-span-1 text-right font-mono text-sm text-slate-300">
                     {trade.amount.toLocaleString()}
                   </div>

                   {/* Price */}
                   <div className="col-span-1 text-right font-mono text-sm text-slate-200">
                      ${trade.price.toFixed(2)}
                   </div>

                   {/* Total Value */}
                   <div className="col-span-1 text-right font-mono text-sm text-white">
                      ${(trade.amount * trade.price).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                   </div>

                   {/* Time */}
                   <div className="col-span-1 text-right text-xs text-slate-500">
                      {trade.timeAgo}
                   </div>
                 </div>
               ))}

               {/* Empty state for live markets */}
               {liveMarketId && !isLoadingTrades && filteredLiveTrades.length === 0 && (
                 <div className="p-8 text-center text-slate-500">
                   <Activity size={32} className="mx-auto text-slate-600 mb-3" />
                   <p className="text-sm text-slate-400 mb-1">
                     {filterOutcomeId !== 'all' ? 'No trades for this outcome' : 'No trades yet'}
                   </p>
                   <p className="text-xs text-slate-500">
                     {filterOutcomeId !== 'all'
                       ? 'Try selecting "All" to see all trades'
                       : 'Be the first to trade on this market!'
                     }
                   </p>
                 </div>
               )}

               {/* Empty state for mock markets */}
               {!liveMarketId && filteredTrades.length === 0 && (
                 <div className="p-8 text-center text-slate-500">
                   No activity found for this filter.
                 </div>
               )}
            </div>
          </div>
        )}

        {/* MY ORDERS */}
        {activeTab === 'myorders' && (
          <div>
            {/* Sub-filter: Active / History */}
            <div className="flex items-center gap-2 p-3 bg-slate-800/20 border-b border-slate-700/50">
              <button
                onClick={() => setOrdersFilter('active')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full transition-colors ${
                  ordersFilter === 'active'
                    ? 'bg-bch-green text-white'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Clock size={12} /> Active
                {myOrders.length > 0 && ordersFilter !== 'active' && (
                  <span className="bg-slate-600 text-white text-[10px] px-1.5 py-0.5 rounded-full ml-1">
                    {myOrders.length}
                  </span>
                )}
              </button>
              <button
                onClick={() => setOrdersFilter('history')}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full transition-colors ${
                  ordersFilter === 'history'
                    ? 'bg-bch-green text-white'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <History size={12} /> History
                {historicalOrders.length > 0 && ordersFilter !== 'history' && (
                  <span className="bg-slate-600 text-white text-[10px] px-1.5 py-0.5 rounded-full ml-1">
                    {historicalOrders.length}
                  </span>
                )}
              </button>
            </div>

            {/* Outcome filter for multi-outcome markets */}
            {isMultiOutcome && <FilterBar />}

            <div className="divide-y divide-slate-700/50">
              {/* Header - different columns for active vs history, extra column for multi-outcome */}
              {ordersFilter === 'active' ? (
                <div className={`grid px-4 py-2 text-xs text-slate-500 uppercase font-semibold bg-slate-800/30 ${isMultiOutcome ? 'grid-cols-7' : 'grid-cols-6'}`}>
                  {isMultiOutcome && <span className="col-span-1">Bet</span>}
                  <span className="col-span-1">Type</span>
                  <span className="col-span-1">Side</span>
                  <span className="col-span-1 text-right">Amount</span>
                  <span className="col-span-1 text-right">Price</span>
                  <span className="col-span-1 text-right">Locked</span>
                  <span className="col-span-1 text-right">Action</span>
                </div>
              ) : (
                <div className={`grid px-4 py-2 text-xs text-slate-500 uppercase font-semibold bg-slate-800/30 ${isMultiOutcome ? 'grid-cols-8' : 'grid-cols-7'}`}>
                  <span className="col-span-1">Status</span>
                  {isMultiOutcome && <span className="col-span-1">Bet</span>}
                  <span className="col-span-1">Type</span>
                  <span className="col-span-1">Side</span>
                  <span className="col-span-1 text-right">Filled</span>
                  <span className="col-span-1 text-right">Price</span>
                  <span className="col-span-1 text-right">Date</span>
                  <span className="col-span-1 text-right">Tx</span>
                </div>
              )}

              {/* Loading state */}
              {isLoadingOrders && (
                <div className="p-8 text-center">
                  <Loader2 size={24} className="mx-auto text-slate-500 animate-spin mb-2" />
                  <p className="text-sm text-slate-500">Loading orders...</p>
                </div>
              )}

              {/* Warning banner for resolved markets with stranded orders */}
              {!isLoadingOrders && ordersFilter === 'active' && (market.status === 'resolved' || market.outcome) && myOrders.length > 0 && (
                <div className="m-3 p-3 bg-amber-900/20 border border-amber-800/30 rounded-lg">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400 mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="text-sm text-amber-400 font-medium">
                        Market Resolved - Orders Stranded
                      </p>
                      <p className="text-xs text-amber-400/70 mt-1">
                        This market has been resolved. Your active orders will never be filled.
                        Cancel them to reclaim your locked funds.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Active Orders list */}
              {!isLoadingOrders && ordersFilter === 'active' && filteredMyOrders.length > 0 && filteredMyOrders.map((order) => {
                const isBuyOrder = order.covenantType === 'buy';
                const lockedAmount = order.remainingAmount;
                const musdLocked = isBuyOrder
                  ? (BigInt(order.remainingAmount) * BigInt(order.price)) / 10000000n
                  : 0n;

                return (
                  <div
                    key={order.orderId}
                    className={`grid px-4 py-3 items-center hover:bg-slate-800/30 ${isMultiOutcome ? 'grid-cols-7' : 'grid-cols-6'}`}
                  >
                    {/* Bet (Outcome) - only for multi-outcome */}
                    {isMultiOutcome && (
                      <div className="col-span-1">
                        <span className="text-sm text-slate-300 font-medium truncate" title={getOutcomeLabel(order.marketId)}>
                          {getOutcomeLabel(order.marketId)}
                        </span>
                      </div>
                    )}
                    <div className="col-span-1">
                      <span className={`text-xs px-2 py-1 rounded font-bold shadow-sm ${
                        isBuyOrder
                          ? 'bg-emerald-900/30 text-emerald-400'
                          : 'bg-rose-900/30 text-rose-400'
                      }`}>
                        {isBuyOrder ? 'BUY' : 'SELL'}
                      </span>
                    </div>
                    <div className="col-span-1">
                      <span className={`text-xs px-2 py-1 rounded font-bold shadow-sm ${
                        order.tokenType === 'YES'
                          ? 'bg-market-yes text-white'
                          : 'bg-market-no text-white'
                      }`}>
                        {order.tokenType}
                      </span>
                    </div>
                    <div className="col-span-1 text-right font-mono text-sm text-slate-300">
                      {formatTokenAmount(order.remainingAmount)}
                    </div>
                    <div className="col-span-1 text-right font-mono text-sm text-slate-200">
                      {formatPrice(order.price)}
                    </div>
                    <div className="col-span-1 text-right font-mono text-sm text-white">
                      {isBuyOrder
                        ? formatMusd(musdLocked.toString())
                        : `${formatTokenAmount(lockedAmount)} tokens`
                      }
                    </div>
                    <div className="col-span-1 text-right flex items-center justify-end gap-2">
                      <button
                        onClick={() => {
                          const explorerUrl = `https://chipnet.chaingraph.cash/tx/${order.lockTxid}`;
                          window.open(explorerUrl, '_blank');
                        }}
                        className="p-1.5 text-slate-500 hover:text-bch-green transition-colors"
                        title="View on explorer"
                      >
                        <ExternalLink size={14} />
                      </button>
                      <button
                        onClick={() => showCancelConfirmation(order)}
                        disabled={cancellingOrderId === order.orderId || !yesTokenCategory || !noTokenCategory}
                        className={`text-xs px-2 py-1 rounded transition-colors flex items-center gap-1 ${
                          cancellingOrderId === order.orderId
                            ? 'bg-slate-700 text-slate-400 cursor-wait'
                            : 'bg-rose-900/30 text-rose-400 hover:bg-rose-900/50'
                        }`}
                        title={
                          !yesTokenCategory || !noTokenCategory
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
                );
              })}

              {/* Historical Orders list - now uses expanded historyEntries */}
              {!isLoadingOrders && ordersFilter === 'history' && filteredHistoryEntries.length > 0 && filteredHistoryEntries.map((entry) => {
                const { order, entryType, eventDate, displayAmount } = entry;
                const isBuyOrder = order.side === 'buy';

                // Determine status display based on entry type
                const isFillEntry = entryType === 'fill';
                const isPartialFill = isFillEntry && order.status !== 'filled';

                // Status config for this specific entry
                const statusConfig = isFillEntry
                  ? isPartialFill
                    ? { icon: Clock, color: 'text-amber-400', bg: 'bg-amber-900/30', label: 'Partial Fill' }
                    : { icon: CheckCircle2, color: 'text-emerald-400', bg: 'bg-emerald-900/30', label: 'Filled' }
                  : { icon: XCircle, color: 'text-rose-400', bg: 'bg-rose-900/30', label: 'Cancelled' };

                const StatusIcon = statusConfig.icon;

                return (
                  <div
                    key={entry.id}
                    className={`grid px-4 py-3 items-center hover:bg-slate-800/30 ${isMultiOutcome ? 'grid-cols-8' : 'grid-cols-7'}`}
                  >
                    {/* Status */}
                    <div className="col-span-1">
                      <span className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded font-medium ${statusConfig.bg} ${statusConfig.color}`}>
                        <StatusIcon size={12} />
                        {statusConfig.label}
                      </span>
                    </div>
                    {/* Bet (Outcome) - only for multi-outcome */}
                    {isMultiOutcome && (
                      <div className="col-span-1">
                        <span className="text-sm text-slate-300 font-medium truncate" title={getOutcomeLabel(order.marketId)}>
                          {getOutcomeLabel(order.marketId)}
                        </span>
                      </div>
                    )}
                    {/* Type */}
                    <div className="col-span-1">
                      <span className={`text-xs px-2 py-1 rounded font-bold shadow-sm ${
                        isBuyOrder
                          ? 'bg-emerald-900/30 text-emerald-400'
                          : 'bg-rose-900/30 text-rose-400'
                      }`}>
                        {isBuyOrder ? 'BUY' : 'SELL'}
                      </span>
                    </div>
                    {/* Side */}
                    <div className="col-span-1">
                      <span className={`text-xs px-2 py-1 rounded font-bold shadow-sm ${
                        order.tokenType.toUpperCase() === 'YES'
                          ? 'bg-market-yes text-white'
                          : 'bg-market-no text-white'
                      }`}>
                        {order.tokenType.toUpperCase()}
                      </span>
                    </div>
                    {/* Amount - show relevant amount for this entry */}
                    <div className="col-span-1 text-right font-mono text-sm text-slate-300">
                      {formatTokenAmount(displayAmount)}/{formatTokenAmount(order.amount)}
                    </div>
                    {/* Price */}
                    <div className="col-span-1 text-right font-mono text-sm text-slate-200">
                      {formatPrice(order.price)}
                    </div>
                    {/* Date - shows when THIS event happened */}
                    <div className="col-span-1 text-right text-xs text-slate-400">
                      {eventDate.toLocaleDateString()}
                    </div>
                    {/* Explorer link */}
                    <div className="col-span-1 text-right">
                      {order.lockTxid && (
                        <button
                          onClick={() => {
                            const explorerUrl = `https://chipnet.chaingraph.cash/tx/${order.lockTxid}`;
                            window.open(explorerUrl, '_blank');
                          }}
                          className="p-1.5 text-slate-500 hover:text-bch-green transition-colors"
                          title="View on explorer"
                        >
                          <ExternalLink size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Empty state for active orders */}
              {!isLoadingOrders && ordersFilter === 'active' && filteredMyOrders.length === 0 && (
                <div className="p-8 text-center">
                  <ClipboardList size={32} className="mx-auto text-slate-600 mb-3" />
                  <p className="text-sm text-slate-400 mb-1">
                    {filterOutcomeId !== 'all' ? 'No active orders for this outcome' : 'No active orders'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {filterOutcomeId !== 'all'
                      ? 'Try selecting "All" to see all orders'
                      : liveMarketId
                        ? 'Place a limit order to see it here'
                        : 'This market is not yet active on the orderbook'
                    }
                  </p>
                </div>
              )}

              {/* Empty state for historical orders */}
              {!isLoadingOrders && ordersFilter === 'history' && filteredHistoryEntries.length === 0 && (
                <div className="p-8 text-center">
                  <History size={32} className="mx-auto text-slate-600 mb-3" />
                  <p className="text-sm text-slate-400 mb-1">
                    {filterOutcomeId !== 'all' ? 'No order history for this outcome' : 'No order history'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {filterOutcomeId !== 'all'
                      ? 'Try selecting "All" to see all history'
                      : 'Filled and cancelled orders will appear here'
                    }
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Cancel Order Confirmation Dialog */}
      {orderToCancel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700">
              <h3 className="text-lg font-semibold text-white">Cancel Order</h3>
              <button
                onClick={() => setOrderToCancel(null)}
                className="p-1 text-slate-400 hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>

            {/* Content */}
            <div className="px-5 py-4">
              <p className="text-slate-300 mb-4">
                Are you sure you want to cancel this order?
              </p>

              {/* Order summary */}
              <div className="bg-slate-800/50 rounded-lg p-4 mb-4">
                <div className="flex items-center gap-3 mb-3">
                  <span className={`text-xs px-2 py-1 rounded font-bold ${
                    orderToCancel.covenantType === 'buy'
                      ? 'bg-emerald-900/30 text-emerald-400'
                      : 'bg-rose-900/30 text-rose-400'
                  }`}>
                    {orderToCancel.covenantType === 'buy' ? 'BUY' : 'SELL'}
                  </span>
                  <span className={`text-xs px-2 py-1 rounded font-bold ${
                    orderToCancel.tokenType === 'YES'
                      ? 'bg-market-yes text-white'
                      : 'bg-market-no text-white'
                  }`}>
                    {orderToCancel.tokenType}
                  </span>
                  <span className="text-sm text-slate-400">
                    @ {formatPrice(orderToCancel.price)}
                  </span>
                </div>
                <div className="text-sm text-slate-300">
                  <strong>Amount:</strong> {formatTokenAmount(orderToCancel.remainingAmount)} shares
                </div>
                {orderToCancel.covenantType === 'buy' && (
                  <div className="text-sm text-slate-300 mt-1">
                    <strong>MUSD Locked:</strong>{' '}
                    <span className="text-white font-mono">
                      {formatMusd(((BigInt(orderToCancel.remainingAmount) * BigInt(orderToCancel.price)) / 10000000n).toString())}
                    </span>
                  </div>
                )}
              </div>

              {/* Explanation */}
              <div className="bg-emerald-900/20 border border-emerald-800/30 rounded-lg p-4">
                <p className="text-sm text-emerald-300">
                  {orderToCancel.covenantType === 'buy' ? (
                    <>
                      Your locked{' '}
                      <strong>
                        {formatMusd(((BigInt(orderToCancel.remainingAmount) * BigInt(orderToCancel.price)) / 10000000n).toString())}
                      </strong>{' '}
                      will be unlocked and returned to your wallet.
                    </>
                  ) : (
                    <>
                      Your locked{' '}
                      <strong>{formatTokenAmount(orderToCancel.remainingAmount)} {orderToCancel.tokenType} tokens</strong>{' '}
                      will be unlocked and returned to your wallet.
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-slate-700">
              <button
                onClick={() => setOrderToCancel(null)}
                className="px-4 py-2 text-sm font-medium text-slate-400 hover:text-white transition-colors"
              >
                Keep Order
              </button>
              <button
                onClick={() => handleCancelOrder(orderToCancel)}
                className="px-4 py-2 text-sm font-medium bg-rose-600 hover:bg-rose-500 text-white rounded-lg transition-colors"
              >
                Cancel Order
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MarketTabs;
