/**
 * OrderFillButton - Component for filling covenant-locked orders
 * 
 * Displays a button that allows users to fill or partially fill
 * covenant-locked orders on an activated market.
 */

import React, { useState, useCallback } from 'react';
import { Loader2, ShoppingCart, X, AlertCircle, Check, Info } from 'lucide-react';
import { useWallet } from '../src/wallet';
import { 
  FillableOrder, 
  recordFill 
} from '../src/services/orderBookApi';
import Button from './Button';

// =============================================================================
// Types
// =============================================================================

interface OrderFillButtonProps {
  order: FillableOrder;
  /** Called when fill is successful */
  onFillSuccess?: (txid: string) => void;
  /** Called when modal is closed */
  onClose?: () => void;
  /** Size variant */
  size?: 'sm' | 'md';
}

// =============================================================================
// Helper Functions
// =============================================================================

const TOKEN_SCALE = 100000n;
const PRICE_SCALE = 100000000n;
const BCH_PRICE_USD = 500; // Hardcoded for chipnet testing

/**
 * Calculate BCH amount for a fill
 */
function calculateBchForFill(fillAmount: bigint, priceRaw: bigint): bigint {
  // price is in PRICE_SCALE (100M = $1.00)
  // fillAmount is in TOKEN_SCALE (100K = 1 token)
  // 
  // BCH = (fillAmount/TOKEN_SCALE) * (price/PRICE_SCALE) / BCH_PRICE_USD
  // In sats: BCH = fillAmount * price / (TOKEN_SCALE * BCH_PRICE_USD)
  //        = fillAmount * price / 50,000,000
  const divisor = TOKEN_SCALE * BigInt(BCH_PRICE_USD);
  return (fillAmount * priceRaw) / divisor;
}

/**
 * Format token amount for display
 */
function formatTokens(rawAmount: string): string {
  const tokens = Number(BigInt(rawAmount)) / Number(TOKEN_SCALE);
  return tokens.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/**
 * Format price for display
 */
function formatPrice(rawPrice: string): string {
  const price = Number(BigInt(rawPrice)) / Number(PRICE_SCALE);
  return `$${price.toFixed(2)}`;
}

/**
 * Format BCH amount for display
 */
function formatBch(sats: bigint): string {
  const bch = Number(sats) / 100_000_000;
  if (bch < 0.001) {
    return `${Number(sats).toLocaleString()} sats`;
  }
  return `${bch.toFixed(6)} BCH`;
}

// =============================================================================
// Component
// =============================================================================

const OrderFillButton: React.FC<OrderFillButtonProps> = ({
  order,
  onFillSuccess,
  onClose,
  size = 'sm',
}) => {
  const { isConnected, address, balance, connect } = useWallet();
  
  // Modal state
  const [showModal, setShowModal] = useState(false);
  const [fillPercentage, setFillPercentage] = useState(100);
  const [isFilling, setIsFilling] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);
  const [fillSuccess, setFillSuccess] = useState<string | null>(null);
  
  // Calculate fill amounts
  const remainingAmount = BigInt(order.remainingAmount);
  const fillAmount = (remainingAmount * BigInt(fillPercentage)) / 100n;
  const priceRaw = BigInt(order.price);
  const bchForFill = calculateBchForFill(fillAmount, priceRaw);
  
  // Determine what user needs to provide
  const isBuyOrder = order.side === 'buy' || order.covenantType === 'buy';
  // To fill a buy order, user provides tokens and receives BCH
  // To fill a sell order, user provides BCH and receives tokens
  const userProvides = isBuyOrder ? 'tokens' : 'BCH';
  const userReceives = isBuyOrder ? 'BCH' : 'tokens';
  
  // Check if user can fill
  const canFill = isConnected && fillAmount > 0n;
  
  const handleOpenModal = useCallback(() => {
    setShowModal(true);
    setFillError(null);
    setFillSuccess(null);
    setFillPercentage(100);
  }, []);
  
  const handleCloseModal = useCallback(() => {
    setShowModal(false);
    onClose?.();
  }, [onClose]);
  
  const handleFill = useCallback(async () => {
    if (!address) {
      setFillError('Please connect your wallet');
      return;
    }
    
    setIsFilling(true);
    setFillError(null);
    
    try {
      // NOTE: This is a placeholder. The actual fill would require:
      // 1. Building the fill transaction using the covenant contract
      // 2. Signing with WalletConnect
      // 3. Broadcasting the transaction
      // 4. Recording the fill with the orderbook
      
      // For now, show instructions for manual fill
      setFillError(
        `Fill functionality requires on-chain transaction. ` +
        `Use the demo script to fill orders: npm run demo:covenant`
      );
      
      // When implemented, would do something like:
      // const txid = await executeFillTransaction(order, fillAmount, address);
      // await recordFill(order.orderId, {
      //   fillAmount: fillAmount.toString(),
      //   bchAmount: bchForFill.toString(),
      //   taker: address,
      //   txid,
      // });
      // setFillSuccess(txid);
      // onFillSuccess?.(txid);
      
    } catch (err: any) {
      console.error('[OrderFillButton] Fill failed:', err);
      setFillError(err.message || 'Fill failed');
    } finally {
      setIsFilling(false);
    }
  }, [address, order, fillAmount, bchForFill, onFillSuccess]);
  
  return (
    <>
      {/* Fill Button */}
      <button
        onClick={handleOpenModal}
        className={`
          ${size === 'sm' ? 'text-xs px-2 py-1' : 'text-sm px-3 py-1.5'}
          bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 
          font-medium rounded transition-all
          flex items-center gap-1
        `}
      >
        <ShoppingCart size={size === 'sm' ? 12 : 14} />
        Fill
      </button>
      
      {/* Fill Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-800 border border-slate-700 rounded-xl w-full max-w-md mx-4 shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-slate-700">
              <h3 className="text-lg font-bold text-white">
                Fill {isBuyOrder ? 'Buy' : 'Sell'} Order
              </h3>
              <button
                onClick={handleCloseModal}
                className="text-slate-400 hover:text-white p-1"
              >
                <X size={20} />
              </button>
            </div>
            
            {/* Content */}
            <div className="p-4 space-y-4">
              {/* Order Info */}
              <div className="bg-slate-900/50 rounded-lg p-3 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Token Type</span>
                  <span className={`font-medium ${
                    order.tokenType === 'YES' ? 'text-market-yes' : 'text-market-no'
                  }`}>
                    {order.tokenType}
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Price</span>
                  <span className="text-white">{formatPrice(order.price)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Available</span>
                  <span className="text-white">{formatTokens(order.remainingAmount)} tokens</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Order Type</span>
                  <span className="text-emerald-400 font-medium">
                    🔒 Covenant-Locked
                  </span>
                </div>
              </div>
              
              {/* Fill Amount Slider */}
              <div>
                <label className="block text-xs text-slate-400 mb-2">
                  Fill Amount
                </label>
                <div className="flex items-center gap-4">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={fillPercentage}
                    onChange={(e) => setFillPercentage(parseInt(e.target.value))}
                    className="flex-1 h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                  />
                  <span className="text-white font-mono text-sm w-12 text-right">
                    {fillPercentage}%
                  </span>
                </div>
                <div className="flex justify-between text-xs text-slate-500 mt-1">
                  <span>{formatTokens(fillAmount.toString())} tokens</span>
                  <button 
                    onClick={() => setFillPercentage(100)}
                    className="text-emerald-400 hover:text-emerald-300"
                  >
                    MAX
                  </button>
                </div>
              </div>
              
              {/* What You Provide/Receive */}
              <div className="bg-slate-900/50 rounded-lg p-3 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">You Provide</span>
                  <span className="text-rose-400 font-medium">
                    {isBuyOrder 
                      ? `${formatTokens(fillAmount.toString())} ${order.tokenType} tokens`
                      : formatBch(bchForFill)
                    }
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">You Receive</span>
                  <span className="text-emerald-400 font-medium">
                    {isBuyOrder 
                      ? formatBch(bchForFill)
                      : `${formatTokens(fillAmount.toString())} ${order.tokenType} tokens`
                    }
                  </span>
                </div>
              </div>
              
              {/* Info Box */}
              <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-3">
                <div className="flex items-start gap-2">
                  <Info size={14} className="text-blue-400 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-blue-300">
                    <p className="font-medium">Trustless Fill</p>
                    <p className="text-blue-400/80 mt-1">
                      This order is secured by a smart contract. Your transaction
                      will atomically exchange {userProvides} for {userReceives}.
                    </p>
                  </div>
                </div>
              </div>
              
              {/* Error Message */}
              {fillError && (
                <div className="bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                  <div className="flex items-start gap-2">
                    <AlertCircle size={14} className="text-rose-400 mt-0.5 flex-shrink-0" />
                    <span className="text-xs text-rose-300">{fillError}</span>
                  </div>
                </div>
              )}
              
              {/* Success Message */}
              {fillSuccess && (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-3">
                  <div className="flex items-start gap-2">
                    <Check size={14} className="text-emerald-400 mt-0.5 flex-shrink-0" />
                    <div className="text-xs text-emerald-300">
                      <p className="font-medium">Fill Successful!</p>
                      <p className="text-emerald-400/80 mt-1 font-mono">
                        TX: {fillSuccess.slice(0, 8)}...{fillSuccess.slice(-8)}
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
            
            {/* Footer */}
            <div className="p-4 border-t border-slate-700">
              {!isConnected ? (
                <Button
                  fullWidth
                  variant="primary"
                  onClick={connect}
                >
                  Connect Wallet
                </Button>
              ) : (
                <Button
                  fullWidth
                  variant="yes"
                  onClick={handleFill}
                  disabled={!canFill || isFilling || !!fillSuccess}
                >
                  {isFilling ? (
                    <>
                      <Loader2 className="animate-spin mr-2" size={16} />
                      Processing...
                    </>
                  ) : fillSuccess ? (
                    <>
                      <Check className="mr-2" size={16} />
                      Filled!
                    </>
                  ) : (
                    `Fill Order (${formatTokens(fillAmount.toString())} tokens)`
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default OrderFillButton;
