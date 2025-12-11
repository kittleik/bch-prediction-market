import React, { useState, useRef, useEffect } from 'react';
import Button from './Button';
import { Market, OutcomeType } from '../types';
import { Info, Wallet, ChevronDown, Check, Loader2, AlertCircle } from 'lucide-react';
import { useWallet, useOrderSigning, submitOrder } from '../src/wallet';
import { OrderSide, OrderTokenType, OrderType } from '../src/sdk/types';

interface TradeFormProps {
  market: Market;
  relatedMarkets?: Market[];
  onNavigate?: (id: string) => void;
  onOpenInfo?: () => void;
  selectedSide?: OutcomeType;
  onSideChange?: (side: OutcomeType) => void;
}

const TradeForm: React.FC<TradeFormProps> = ({ 
  market, 
  relatedMarkets = [], 
  onNavigate, 
  onOpenInfo,
  selectedSide = OutcomeType.YES,
  onSideChange 
}) => {
  // Wallet state
  const { isConnected, connect, isConnecting } = useWallet();
  const { createAndSignOrder, isSigningOrder, signingError } = useOrderSigning();

  // Use props if available, otherwise internal state (fallback)
  const [internalSide, setInternalSide] = useState<OutcomeType>(OutcomeType.YES);
  const outcome = onSideChange ? selectedSide : internalSide;
  const setOutcome = (side: OutcomeType) => {
    if (onSideChange) {
      onSideChange(side);
    } else {
      setInternalSide(side);
    }
  };

  const [mode, setMode] = useState<'buy' | 'sell'>('buy');
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
  const [amount, setAmount] = useState<string>('');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [shares, setShares] = useState<string>('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const currentPrice = outcome === OutcomeType.YES ? market.probYes : market.probNo;
  
  // Market order calculations
  const marketPotentialReturn = amount ? (parseFloat(amount) / currentPrice).toFixed(2) : '0.00';
  const marketPotentialProfit = amount ? (parseFloat(marketPotentialReturn) - parseFloat(amount)).toFixed(2) : '0.00';
  const marketRoi = amount ? (((parseFloat(marketPotentialReturn) - parseFloat(amount)) / parseFloat(amount)) * 100).toFixed(0) : '0';

  // Limit order calculations
  const limitPriceNum = parseFloat(limitPrice) || 0;
  const sharesNum = parseFloat(shares) || 0;
  const limitTotalCost = (limitPriceNum * sharesNum).toFixed(2);
  const limitPotentialReturn = sharesNum.toFixed(2);
  const limitPotentialProfit = shares && limitPrice ? (sharesNum - limitPriceNum * sharesNum).toFixed(2) : '0.00';
  const limitRoi = shares && limitPrice && limitPriceNum > 0 ? (((1 - limitPriceNum) / limitPriceNum) * 100).toFixed(0) : '0';

  // Use the right values based on order type
  const price = orderType === 'market' ? currentPrice : limitPriceNum;
  const potentialReturn = orderType === 'market' ? marketPotentialReturn : limitPotentialReturn;
  const potentialProfit = orderType === 'market' ? marketPotentialProfit : limitPotentialProfit;
  const roi = orderType === 'market' ? marketRoi : limitRoi;

  // Sort by sortOrder if present, otherwise by ID
  const allMarkets = [market, ...relatedMarkets].sort((a, b) => {
    if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
      return a.sortOrder - b.sortOrder;
    }
    // If no sort order, sort by probability descending (favorites first)
    return b.probYes - a.probYes;
  });

  const isManyOptions = allMarkets.length > 3;
  const isSingleMarket = allMarkets.length === 1;

  // Click outside listener for dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Clear success/error messages after a delay
  useEffect(() => {
    if (submitSuccess) {
      const timer = setTimeout(() => setSubmitSuccess(false), 3000);
      return () => clearTimeout(timer);
    }
  }, [submitSuccess]);

  useEffect(() => {
    if (submitError) {
      const timer = setTimeout(() => setSubmitError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [submitError]);

  // Calculate Headline text
  const headlineText = market.outcomeLabel 
    ? (market.outcomeLabel === 'Draw' ? market.outcomeLabel : `${market.outcomeLabel} Win`)
    : market.question;

  // Handle trade execution
  const handleTrade = async () => {
    if (!isConnected) return;
    
    // Validate inputs based on order type
    if (orderType === 'market' && !amount) return;
    if (orderType === 'limit' && (!limitPrice || !shares)) return;

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // Calculate values based on order type
      let amountSats: bigint;
      let priceSats: bigint;
      
      if (orderType === 'market') {
        // Market order: use amount and current market price
        amountSats = BigInt(Math.floor(parseFloat(amount) * 100000));
        priceSats = BigInt(Math.floor(currentPrice * 100000));
      } else {
        // Limit order: use shares and limit price
        amountSats = BigInt(Math.floor(parseFloat(shares) * 100000));
        priceSats = BigInt(Math.floor(parseFloat(limitPrice) * 100000));
      }

      // Create and sign the order
      const signedOrder = await createAndSignOrder({
        marketId: market.id,
        tokenCategory: market.tokenCategory || market.id, // Use market's token category
        tokenType: outcome === OutcomeType.YES ? OrderTokenType.Yes : OrderTokenType.No,
        side: mode === 'buy' ? OrderSide.Buy : OrderSide.Sell,
        amount: amountSats,
        price: priceSats,
        orderType: orderType === 'market' ? OrderType.Market : OrderType.Limit,
      });

      // Submit to order book API
      const result = await submitOrder(signedOrder);

      if (result.success) {
        setSubmitSuccess(true);
        // Clear form
        setAmount('');
        setLimitPrice('');
        setShares('');
        console.log('[TradeForm] Order submitted:', result.orderId);
      } else {
        setSubmitError(result.error || 'Failed to submit order');
      }
    } catch (error: any) {
      console.error('[TradeForm] Trade failed:', error);
      setSubmitError(error.message || 'Trade failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Determine button state and text
  const isLoading = isSigningOrder || isSubmitting || isConnecting;
  const getButtonContent = () => {
    if (isConnecting) {
      return (
        <>
          <Loader2 className="animate-spin mr-2" size={16} />
          Connecting...
        </>
      );
    }
    if (!isConnected) {
      return (
        <>
          <Wallet size={16} className="mr-2" />
          Connect Wallet
        </>
      );
    }
    if (isSigningOrder) {
      return (
        <>
          <Loader2 className="animate-spin mr-2" size={16} />
          Sign in Wallet...
        </>
      );
    }
    if (isSubmitting) {
      return (
        <>
          <Loader2 className="animate-spin mr-2" size={16} />
          Submitting...
        </>
      );
    }
    return `${mode === 'buy' ? 'Buy' : 'Sell'} ${outcome}`;
  };

  return (
    <div className="bg-market-card border border-slate-700 rounded-xl flex flex-col h-auto overflow-hidden">
      
      {/* MARKET SELECTOR AREA - Only show when there are multiple markets */}
      {!isSingleMarket && (
        <div className="border-b border-slate-700 bg-slate-800/50">
          
          {isManyOptions ? (
            // DROPDOWN for many options
            <div className="p-4" ref={dropdownRef}>
               <label className="text-xs text-slate-400 font-semibold uppercase tracking-wider mb-2 block">
                 Select Outcome
               </label>
               <div className="relative">
                 <button
                   onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                   className="w-full flex items-center justify-between bg-slate-900 border border-slate-700 hover:border-slate-500 text-white py-3 px-4 rounded-lg transition-all"
                 >
                   <span className="font-medium flex items-center gap-2">
                     <span 
                       className="w-3 h-3 rounded-full flex-shrink-0"
                       style={{ backgroundColor: market.color || '#3B82F6' }}
                     />
                     {market.outcomeLabel || market.question}
                     <span className="text-slate-400 text-sm font-normal">
                       ({Math.round(market.probYes * 100)}%)
                     </span>
                   </span>
                   <ChevronDown size={16} className={`text-slate-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
                 </button>

                 {isDropdownOpen && (
                   <div className="absolute top-full left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-20">
                     {allMarkets.map((m, index) => {
                       // Determine color for the dot
                       let dotColor = m.color || '#3B82F6';
                       if (!m.color) {
                         if (m.outcomeLabel === 'Draw' || m.question?.includes('Draw')) {
                           dotColor = '#64748b';
                         } else if (index === 1 && allMarkets.length > 2) {
                           dotColor = '#F59E0B';
                         }
                       }
                       
                       return (
                         <button
                           key={m.id}
                           onClick={() => {
                             onNavigate?.(m.id);
                             setIsDropdownOpen(false);
                           }}
                           className={`w-full text-left px-4 py-3 text-sm flex items-center justify-between hover:bg-slate-700 transition-colors ${
                             m.id === market.id ? 'bg-slate-700/50 text-bch-green' : 'text-slate-200'
                           }`}
                         >
                           <span className="flex items-center gap-2">
                             <span 
                               className="w-3 h-3 rounded-full flex-shrink-0"
                               style={{ backgroundColor: dotColor }}
                             />
                             {m.outcomeLabel || m.groupTitle || m.question}
                           </span>
                           <div className="flex items-center gap-3">
                             <span className="font-mono text-slate-400">{Math.round(m.probYes * 100)}%</span>
                             {m.id === market.id && <Check size={14} />}
                           </div>
                         </button>
                       );
                     })}
                   </div>
                 )}
               </div>
            </div>
          ) : (
            // FULL WIDTH TABS for <= 3 options
            // Using grid to split width equally
            <div className="grid" style={{ gridTemplateColumns: `repeat(${allMarkets.length}, minmax(0, 1fr))` }}>
              {allMarkets.map((m, index) => {
                const isActive = m.id === market.id;
                // Determine border classes based on index to create separators
                const borderClass = index !== allMarkets.length - 1 ? 'border-r border-slate-700' : '';
                
                // Determine active color
                let activeColor = '#3B82F6'; // Default Blue
                if (m.color) {
                  activeColor = m.color;
                } else if (m.outcomeLabel === 'Draw' || m.question.includes('Draw')) {
                  activeColor = '#64748b'; // Slate Gray
                } else {
                   // Fallback scheme for 2 options: Blue vs Orange
                   if (allMarkets.length === 2) {
                      activeColor = index === 0 ? '#3B82F6' : '#F59E0B';
                   } 
                   // Fallback scheme for 3 options: Blue - Gray - Orange (if no specific Draw label caught above)
                   else if (allMarkets.length === 3) {
                      if (index === 0) activeColor = '#3B82F6';
                      else if (index === 1) activeColor = '#64748b';
                      else activeColor = '#F59E0B';
                   }
                }
                
                return (
                  <button
                    key={m.id}
                    onClick={() => onNavigate?.(m.id)}
                    className={`
                      relative flex flex-col items-center justify-center py-4 px-2 transition-all 
                      ${borderClass}
                      ${isActive ? 'bg-slate-700/30' : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'}
                    `}
                  >
                    <span className={`text-sm font-bold mb-0.5 ${isActive ? 'text-white' : 'text-slate-300'}`}>
                      {m.outcomeLabel || m.question}
                    </span>
                    <span 
                      className={`text-xs font-mono`}
                      style={{ color: isActive ? activeColor : undefined }}
                    >
                       <span className={isActive ? '' : 'text-slate-500'}>
                          {Math.round(m.probYes * 100)}%
                       </span>
                    </span>
                    
                    {/* Active Indicator Bar */}
                    {isActive && (
                      <div 
                        className="absolute bottom-0 left-0 right-0 h-0.5" 
                        style={{ backgroundColor: activeColor }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main Form Content */}
      <div className="p-4 pt-5">
        
        {/* Outcome Headline */}
        <div className="mb-4 text-center">
             <span className="text-slate-400 text-xs font-bold uppercase tracking-wider block mb-1">Outcome</span>
             <div className="flex items-center justify-center gap-2">
               <h3 className="text-white text-lg font-bold leading-tight">
                 {headlineText}
               </h3>
               <button 
                 onClick={onOpenInfo}
                 className="text-slate-400 hover:text-white transition-colors"
                 title="Market Rules"
               >
                 <Info size={16} />
               </button>
             </div>
        </div>

        {/* Buy/Sell Tabs with Order Type */}
        <div className="flex items-center justify-between mb-5">
          {/* Buy/Sell Toggle */}
          <div className="flex bg-slate-900 rounded-lg p-1">
            <button 
              onClick={() => setMode('buy')}
              className={`px-5 text-sm font-medium py-1.5 rounded-md transition-all ${mode === 'buy' ? 'bg-slate-700 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Buy
            </button>
            <button 
              onClick={() => setMode('sell')}
              className={`px-5 text-sm font-medium py-1.5 rounded-md transition-all ${mode === 'sell' ? 'bg-slate-700 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Sell
            </button>
          </div>

          {/* Order Type - subtle text toggle */}
          <div className="flex items-center gap-1 text-xs">
            <button 
              onClick={() => setOrderType('market')}
              className={`px-2 py-1 rounded transition-all ${orderType === 'market' ? 'text-white font-medium' : 'text-slate-500 hover:text-slate-300'}`}
            >
              Market
            </button>
            <span className="text-slate-600">|</span>
            <button 
              onClick={() => setOrderType('limit')}
              className={`px-2 py-1 rounded transition-all ${orderType === 'limit' ? 'text-white font-medium' : 'text-slate-500 hover:text-slate-300'}`}
            >
              Limit
            </button>
          </div>
        </div>

        {/* Outcome Selector (YES/NO) */}
        <div className="flex gap-3 mb-6">
          <button
            onClick={() => setOutcome(OutcomeType.YES)}
            className={`flex-1 flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all ${
              outcome === OutcomeType.YES 
                ? 'border-market-yes bg-market-yes/10 text-white' 
                : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
            }`}
          >
            <span className="text-lg font-bold">YES</span>
            <span className={`text-sm ${outcome === OutcomeType.YES ? 'text-market-yes' : ''}`}>
              ${market.probYes.toFixed(2)}
            </span>
          </button>

          <button
            onClick={() => setOutcome(OutcomeType.NO)}
            className={`flex-1 flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all ${
              outcome === OutcomeType.NO 
                ? 'border-market-no bg-market-no/10 text-white' 
                : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
            }`}
          >
            <span className="text-lg font-bold">NO</span>
            <span className={`text-sm ${outcome === OutcomeType.NO ? 'text-market-no' : ''}`}>
              ${market.probNo.toFixed(2)}
            </span>
          </button>
        </div>

        {/* Input Fields - differ based on order type */}
        {orderType === 'market' ? (
          // Market Order: Amount input
          <div className="mb-4">
            <div className="flex justify-between text-xs text-slate-400 mb-1.5">
              <span>Amount (MUSD)</span>
              <span className="flex items-center gap-1 cursor-pointer hover:text-bch-green">
                <Wallet size={10} /> Bal: 1,250 MUSD
              </span>
            </div>
            <div className="relative">
              <input 
                type="number" 
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                disabled={isLoading}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg py-3 px-4 text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green disabled:opacity-50"
              />
              <button 
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-bch-green bg-bch-green/10 px-2 py-1 rounded hover:bg-bch-green/20 disabled:opacity-50"
                disabled={isLoading}
              >
                MAX
              </button>
            </div>
          </div>
        ) : (
          // Limit Order: Price and Shares inputs
          <div className="space-y-3 mb-4">
            {/* Limit Price Input */}
            <div>
              <div className="flex justify-between text-xs text-slate-400 mb-1.5">
                <span>Limit Price</span>
                <span className="text-slate-500">
                  Market: ${currentPrice.toFixed(2)}
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                <input 
                  type="number" 
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  placeholder="0.00"
                  step="0.01"
                  min="0.01"
                  max="0.99"
                  disabled={isLoading}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg py-3 pl-8 pr-4 text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green disabled:opacity-50"
                />
              </div>
            </div>

            {/* Shares Input */}
            <div>
              <div className="flex justify-between text-xs text-slate-400 mb-1.5">
                <span>Shares</span>
                <span className="flex items-center gap-1 cursor-pointer hover:text-bch-green">
                  <Wallet size={10} /> Bal: 1,250 MUSD
                </span>
              </div>
              <div className="relative">
                <input 
                  type="number" 
                  value={shares}
                  onChange={(e) => setShares(e.target.value)}
                  placeholder="0"
                  disabled={isLoading}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg py-3 px-4 text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green disabled:opacity-50"
                />
              </div>
            </div>

            {/* Total Cost Display */}
            {limitPrice && shares && (
              <div className="bg-slate-900/50 rounded-lg px-4 py-3 border border-slate-700/50">
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">Total Cost</span>
                  <span className="text-white font-medium">{limitTotalCost} MUSD</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Summary */}
        <div className="space-y-2 mb-6 text-sm">
          {orderType === 'market' ? (
            <>
              <div className="flex justify-between">
                <span className="text-slate-400">Avg Price</span>
                <span className="text-white font-medium">${currentPrice.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Est. Shares</span>
                <span className="text-white font-medium">{marketPotentialReturn}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-700">
                <span className="text-slate-400">Potential Return</span>
                <span className="text-bch-green font-medium">+{marketPotentialProfit} MUSD ({marketRoi}%)</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex justify-between">
                <span className="text-slate-400">Limit Price</span>
                <span className="text-white font-medium">${limitPrice || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Shares</span>
                <span className="text-white font-medium">{shares || '0'}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-700">
                <span className="text-slate-400">If Wins</span>
                <span className="text-bch-green font-medium">
                  +{limitPotentialProfit} MUSD ({limitRoi}%)
                </span>
              </div>
            </>
          )}
        </div>

        {/* Success Message */}
        {submitSuccess && (
          <div className="mb-4 p-3 bg-emerald-900/20 border border-emerald-800/50 rounded-lg flex items-center gap-2">
            <Check className="text-emerald-400" size={16} />
            <span className="text-emerald-400 text-sm">Order submitted successfully!</span>
          </div>
        )}

        {/* Error Message */}
        {(submitError || signingError) && (
          <div className="mb-4 p-3 bg-rose-900/20 border border-rose-800/50 rounded-lg flex items-center gap-2">
            <AlertCircle className="text-rose-400 flex-shrink-0" size={16} />
            <span className="text-rose-400 text-sm">{submitError || signingError}</span>
          </div>
        )}

        {/* Action Button */}
        <div className="mt-auto">
          <Button 
            fullWidth 
            size="lg"
            variant={!isConnected ? 'primary' : (outcome === OutcomeType.YES ? 'yes' : 'no')}
            disabled={isConnected && (orderType === 'market' ? !amount : (!limitPrice || !shares)) || isLoading}
            onClick={isConnected ? handleTrade : connect}
          >
            {getButtonContent()}
          </Button>
          <div className="flex items-center gap-1 justify-center mt-3 text-xs text-slate-500">
            <Info size={12} />
            <span>Fee: 0.0% (Introductory)</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TradeForm;
