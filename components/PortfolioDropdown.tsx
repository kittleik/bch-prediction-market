/**
 * Portfolio Dropdown Component
 *
 * Shows summary of user's portfolio (MUSD balance, token count, order count)
 * with a link to the full Portfolio page.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Briefcase,
  ChevronDown,
  DollarSign,
  Coins,
  ClipboardList,
  RefreshCw,
  ArrowRight,
} from 'lucide-react';
import { useWallet } from '../src/wallet';
import { getFillableOrders } from '../src/services/orderBookApi';
import { listMarkets, StoredMarket } from '../src/services/coordinatorApi';

// =============================================================================
// Constants
// =============================================================================

const TOKEN_SCALE = 100000n;
const MUSD_SCALE = 1000000n;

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
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [tokenCount, setTokenCount] = useState(0);
  const [orderCount, setOrderCount] = useState(0);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, right: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);

  const handleToggle = () => {
    if (!isOpen && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + 8,
        right: window.innerWidth - rect.right,
      });
    }
    setIsOpen(!isOpen);
  };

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

  // Count token holdings when balance or markets change
  useEffect(() => {
    if (!balance?.tokens || markets.length === 0) {
      setTokenCount(0);
      return;
    }

    let count = 0;
    for (const [category, info] of balance.tokens.entries()) {
      if (info.fungible > 0n) {
        // Check if it's a market token
        const isMarketToken = markets.some(
          m => m.yesCategoryTxid === category || m.noCategoryTxid === category
        );
        if (isMarketToken) {
          count++;
        }
      }
    }
    setTokenCount(count);
  }, [balance, markets]);

  // Fetch user's active order count
  const fetchOrderCount = useCallback(async () => {
    if (!address || !tokenAddress || markets.length === 0) return;

    setIsLoadingOrders(true);
    try {
      let count = 0;

      for (const market of markets) {
        if (market.status !== 'active') continue;

        try {
          const response = await getFillableOrders(market.id);
          const userOrders = response.fillableOrders.filter(
            o => o.maker === address || o.maker === tokenAddress
          );
          count += userOrders.length;
        } catch {
          // Silently skip markets that fail
        }
      }

      setOrderCount(count);
    } catch (err) {
      console.error('[Portfolio] Failed to fetch order count:', err);
    } finally {
      setIsLoadingOrders(false);
    }
  }, [address, tokenAddress, markets]);

  // Fetch order count when dropdown opens or markets load
  useEffect(() => {
    if (isOpen && markets.length > 0) {
      fetchOrderCount();
    }
  }, [isOpen, markets, fetchOrderCount]);

  // Refresh data
  const handleRefresh = async (e: React.MouseEvent) => {
    e.stopPropagation();
    await Promise.all([
      refreshBalance(),
      refreshMusdBalance(),
      fetchOrderCount(),
    ]);
  };

  // Navigate to portfolio page
  const handleViewPortfolio = () => {
    setIsOpen(false);
    navigate('/portfolio');
  };

  // Format MUSD amount
  const formatMusd = (amount: bigint): string => {
    const value = Number(amount) / Number(MUSD_SCALE);
    return value.toFixed(2);
  };

  // Don't render if not connected
  if (!isConnected) {
    return null;
  }

  const displayMusd = musdBalance ? formatMusd(musdBalance) : '0.00';
  const isLoading = isLoadingBalance || isLoadingOrders;

  return (
    <div className="relative hidden md:block">
      {/* Trigger Button */}
      <button
        ref={triggerRef}
        onClick={handleToggle}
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

      {/* Dropdown Panel - rendered via portal to escape nav's stacking context */}
      {isOpen && createPortal(
        <>
          {/* Backdrop to close dropdown */}
          <div
            className="fixed inset-0 z-[99]"
            onClick={() => setIsOpen(false)}
          />

          <div
            className="fixed w-64 bg-slate-800 border border-slate-700 rounded-xl shadow-xl z-[100] overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200"
            style={{ top: dropdownPosition.top, right: dropdownPosition.right }}
          >
            {/* Header */}
            <div className="p-3 border-b border-slate-700 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Briefcase size={16} className="text-bch-green" />
                Portfolio
              </h3>
              <button
                onClick={handleRefresh}
                disabled={isLoading}
                className="p-1 text-slate-400 hover:text-white transition-colors disabled:opacity-50"
              >
                <RefreshCw
                  size={14}
                  className={isLoading ? 'animate-spin' : ''}
                />
              </button>
            </div>

            {/* Summary Stats */}
            <div className="p-3 space-y-2">
              {/* MUSD Balance */}
              <div className="flex items-center gap-3 p-2 bg-slate-700/30 rounded-lg">
                <div className="w-8 h-8 rounded-full bg-emerald-500/20 flex items-center justify-center">
                  <DollarSign size={16} className="text-emerald-400" />
                </div>
                <div className="flex-1">
                  <p className="text-xs text-slate-400">MUSD Balance</p>
                  <p className="text-sm font-semibold text-white">${displayMusd}</p>
                </div>
              </div>

              {/* Token Holdings */}
              <div className="flex items-center gap-3 p-2 bg-slate-700/30 rounded-lg">
                <div className="w-8 h-8 rounded-full bg-purple-500/20 flex items-center justify-center">
                  <Coins size={16} className="text-purple-400" />
                </div>
                <div className="flex-1">
                  <p className="text-xs text-slate-400">Token Holdings</p>
                  <p className="text-sm font-semibold text-white">
                    {tokenCount} {tokenCount === 1 ? 'position' : 'positions'}
                  </p>
                </div>
              </div>

              {/* Open Orders */}
              <div className="flex items-center gap-3 p-2 bg-slate-700/30 rounded-lg">
                <div className="w-8 h-8 rounded-full bg-blue-500/20 flex items-center justify-center">
                  <ClipboardList size={16} className="text-blue-400" />
                </div>
                <div className="flex-1">
                  <p className="text-xs text-slate-400">Open Orders</p>
                  <p className="text-sm font-semibold text-white">
                    {isLoadingOrders ? '...' : orderCount} {orderCount === 1 ? 'order' : 'orders'}
                  </p>
                </div>
              </div>
            </div>

            {/* View Portfolio Button */}
            <div className="p-3 border-t border-slate-700">
              <button
                onClick={handleViewPortfolio}
                className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-bch-green/20 hover:bg-bch-green/30 text-bch-green rounded-lg text-sm font-medium transition-colors"
              >
                View Portfolio
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </>,
        document.body
      )}
    </div>
  );
};

export default PortfolioDropdown;
