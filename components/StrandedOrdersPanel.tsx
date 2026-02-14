import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Market } from '../types';
import { useWallet } from '../src/wallet';
import { useCovenantLocking } from '../src/wallet/useCovenantLocking';
import { getFillableOrders, FillableOrder } from '../src/services/orderBookApi';
import { AlertTriangle, Loader2, X, ExternalLink } from 'lucide-react';

// Constants for formatting (same as MarketTabs)
const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;
const MUSD_SCALE = 1000000n;

interface StrandedOrdersPanelProps {
  market: Market;
  relatedMarkets?: Market[];
  liveMarketId?: string;
  yesTokenCategory?: string;
  noTokenCategory?: string;
}

// Formatting helpers (same as MarketTabs)
function formatTokenAmount(amount: string): string {
  const value = Number(BigInt(amount)) / Number(TOKEN_SCALE);
  return value.toLocaleString(undefined, { maximumFractionDigits: 0 });
}

function formatPrice(price: string): string {
  const value = Number(BigInt(price)) / Number(PRICE_SCALE);
  return `$${value.toFixed(2)}`;
}

function formatMusd(amount: string): string {
  const value = Number(BigInt(amount)) / Number(MUSD_SCALE);
  return `${value.toFixed(2)} MUSD`;
}

const StrandedOrdersPanel: React.FC<StrandedOrdersPanelProps> = ({
  market,
  relatedMarkets = [],
  liveMarketId,
  yesTokenCategory,
  noTokenCategory,
}) => {
  const { isConnected, address, tokenAddress } = useWallet();
  const { cancelOrderUserSigned, lockStep: cancelStep, lockError: cancelError } = useCovenantLocking();

  const allMarkets = useMemo(() => [market, ...relatedMarkets], [market, relatedMarkets]);

  const [strandedOrders, setStrandedOrders] = useState<FillableOrder[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<FillableOrder | null>(null);

  // Fetch user's stranded orders
  const fetchStrandedOrders = useCallback(async () => {
    if (!liveMarketId || !address) {
      setStrandedOrders([]);
      return;
    }

    setIsLoading(true);
    try {
      const response = await getFillableOrders(liveMarketId);
      const userOrders = response.fillableOrders.filter(
        (o) => o.maker === address || o.maker === tokenAddress
      );
      setStrandedOrders(userOrders);
    } catch (err) {
      console.error('[StrandedOrdersPanel] Failed to fetch orders:', err);
      setStrandedOrders([]);
    } finally {
      setIsLoading(false);
    }
  }, [liveMarketId, address, tokenAddress]);

  useEffect(() => {
    if (isConnected && liveMarketId) {
      fetchStrandedOrders();
    }
  }, [isConnected, liveMarketId, fetchStrandedOrders]);

  // Handle order cancellation
  const handleCancelOrder = useCallback(
    async (order: FillableOrder) => {
      console.log('[StrandedOrdersPanel] handleCancelOrder called', { orderId: order.orderId, tokenType: order.tokenType });
      setOrderToCancel(null);

      // Look up the correct market for this order (may differ from current page in multi-outcome)
      const orderMarket = allMarkets.find(m => m.id === order.marketId);
      const tokenCategory = order.tokenType === 'YES'
        ? (orderMarket?.yesCategoryTxid ?? yesTokenCategory)
        : (orderMarket?.noCategoryTxid ?? noTokenCategory);
      if (!tokenCategory) {
        console.error('[StrandedOrdersPanel] Cannot cancel order: token category not available');
        return;
      }

      setCancellingOrderId(order.orderId);
      const orderWalletPkh = orderMarket?.walletPublicKeyHash ?? market.walletPublicKeyHash;
      try {
        const result = await cancelOrderUserSigned(order, tokenCategory, orderWalletPkh);
        if (result.success) {
          console.log('[StrandedOrdersPanel] Order cancelled successfully:', result.txid);
          setStrandedOrders((prev) => prev.filter((o) => o.orderId !== order.orderId));
        } else {
          console.error('[StrandedOrdersPanel] Cancel returned failure');
        }
      } catch (err) {
        console.error('[StrandedOrdersPanel] Cancel error:', err);
      } finally {
        setCancellingOrderId(null);
      }
    },
    [cancelOrderUserSigned, yesTokenCategory, noTokenCategory, allMarkets, market.walletPublicKeyHash]
  );

  // Don't render if not connected, loading, or no stranded orders
  if (!isConnected) {
    return null;
  }

  if (isLoading) {
    return (
      <div className="bg-market-card border border-slate-700 rounded-xl p-6 mt-4">
        <div className="flex items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-sm">Checking for stranded orders...</span>
        </div>
      </div>
    );
  }

  if (strandedOrders.length === 0) {
    return null;
  }

  return (
    <>
      <div className="bg-market-card border border-slate-700 rounded-xl overflow-hidden mt-4">
        {/* Warning Header */}
        <div className="p-4 bg-amber-900/20 border-b border-amber-800/30">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 mt-0.5 flex-shrink-0" />
            <div>
              <h3 className="text-amber-400 font-semibold">Stranded Orders</h3>
              <p className="text-amber-400/80 text-sm mt-1">
                You have {strandedOrders.length} order{strandedOrders.length > 1 ? 's' : ''} that
                will never be filled because this market has been resolved. Cancel to reclaim your
                locked funds.
              </p>
            </div>
          </div>
        </div>

        {/* Error Banner */}
        {cancelError && !cancellingOrderId && (
          <div className="px-4 py-2 bg-rose-900/20 border-b border-rose-800/30 text-rose-400 text-sm">
            {cancelError}
          </div>
        )}

        {/* Orders List */}
        <div className="divide-y divide-slate-700/50">
          {/* Header */}
          <div className="grid px-4 py-2 text-xs text-slate-500 uppercase font-semibold bg-slate-800/30 grid-cols-6">
            <span className="col-span-1">Type</span>
            <span className="col-span-1">Side</span>
            <span className="col-span-1 text-right">Amount</span>
            <span className="col-span-1 text-right">Price</span>
            <span className="col-span-1 text-right">Locked</span>
            <span className="col-span-1 text-right">Action</span>
          </div>

          {/* Order Rows */}
          {strandedOrders.map((order) => {
            const isBuyOrder = order.covenantType === 'buy';
            const musdLocked = isBuyOrder
              ? (BigInt(order.remainingAmount) * BigInt(order.price)) / 10000000n
              : 0n;

            return (
              <div
                key={order.orderId}
                className="grid px-4 py-3 items-center grid-cols-6 hover:bg-slate-800/30"
              >
                <div className="col-span-1">
                  <span
                    className={`text-xs px-2 py-1 rounded font-bold ${
                      isBuyOrder ? 'bg-emerald-900/30 text-emerald-400' : 'bg-rose-900/30 text-rose-400'
                    }`}
                  >
                    {isBuyOrder ? 'BUY' : 'SELL'}
                  </span>
                </div>
                <div className="col-span-1">
                  <span
                    className={`text-xs px-2 py-1 rounded font-bold ${
                      order.tokenType === 'YES' ? 'bg-market-yes text-white' : 'bg-market-no text-white'
                    }`}
                  >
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
                    : `${formatTokenAmount(order.remainingAmount)} tokens`}
                </div>
                <div className="col-span-1 text-right flex items-center justify-end gap-2">
                  <button
                    onClick={() =>
                      window.open(`https://chipnet.chaingraph.cash/tx/${order.lockTxid}`, '_blank')
                    }
                    className="p-1.5 text-slate-500 hover:text-bch-green transition-colors"
                    title="View on explorer"
                  >
                    <ExternalLink size={14} />
                  </button>
                  <button
                    onClick={() => setOrderToCancel(order)}
                    disabled={cancellingOrderId === order.orderId || !yesTokenCategory || !noTokenCategory}
                    className={`text-xs px-2 py-1 rounded transition-colors flex items-center gap-1 ${
                      cancellingOrderId === order.orderId
                        ? 'bg-slate-700 text-slate-400 cursor-wait'
                        : 'bg-rose-900/30 text-rose-400 hover:bg-rose-900/50'
                    }`}
                  >
                    {cancellingOrderId === order.orderId ? (
                      <>
                        <Loader2 size={12} className="animate-spin" />
                        {cancelStep === 'signing'
                          ? 'Processing...'
                          : cancelStep === 'confirming'
                          ? 'Confirming...'
                          : 'Cancelling...'}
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
        </div>
      </div>

      {/* Cancel Order Confirmation Dialog */}
      {orderToCancel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700">
              <h3 className="text-lg font-semibold text-white">Cancel Stranded Order</h3>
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
                This order is stranded because the market has been resolved. Cancel it to reclaim
                your locked funds.
              </p>

              {/* Order summary */}
              <div className="bg-slate-800/50 rounded-lg p-4 mb-4">
                <div className="flex items-center gap-3 mb-3">
                  <span
                    className={`text-xs px-2 py-1 rounded font-bold ${
                      orderToCancel.covenantType === 'buy'
                        ? 'bg-emerald-900/30 text-emerald-400'
                        : 'bg-rose-900/30 text-rose-400'
                    }`}
                  >
                    {orderToCancel.covenantType === 'buy' ? 'BUY' : 'SELL'}
                  </span>
                  <span
                    className={`text-xs px-2 py-1 rounded font-bold ${
                      orderToCancel.tokenType === 'YES'
                        ? 'bg-market-yes text-white'
                        : 'bg-market-no text-white'
                    }`}
                  >
                    {orderToCancel.tokenType}
                  </span>
                  <span className="text-sm text-slate-400">@ {formatPrice(orderToCancel.price)}</span>
                </div>
                <div className="text-sm text-slate-300">
                  <strong>Amount:</strong> {formatTokenAmount(orderToCancel.remainingAmount)} shares
                </div>
                {orderToCancel.covenantType === 'buy' && (
                  <div className="text-sm text-slate-300 mt-1">
                    <strong>MUSD Locked:</strong>{' '}
                    <span className="text-white font-mono">
                      {formatMusd(
                        (
                          (BigInt(orderToCancel.remainingAmount) * BigInt(orderToCancel.price)) /
                          10000000n
                        ).toString()
                      )}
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
                        {formatMusd(
                          (
                            (BigInt(orderToCancel.remainingAmount) * BigInt(orderToCancel.price)) /
                            10000000n
                          ).toString()
                        )}
                      </strong>{' '}
                      will be unlocked and returned to your wallet.
                    </>
                  ) : (
                    <>
                      Your locked{' '}
                      <strong>
                        {formatTokenAmount(orderToCancel.remainingAmount)} {orderToCancel.tokenType}{' '}
                        tokens
                      </strong>{' '}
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
    </>
  );
};

export default StrandedOrdersPanel;
