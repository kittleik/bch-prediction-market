import React, { useState, useRef, useEffect } from 'react';
import Button from './Button';
import { Market, OutcomeType } from '../types';
import { Info, Wallet, ChevronDown, Check, Loader2, AlertCircle, Lock, Unlock, ExternalLink } from 'lucide-react';
import { 
  useWallet, 
  useOrderSigning, 
  useCovenantLocking, 
  LOCK_STEP_LABELS, 
  type CovenantLockResult,
  type BuyOrderLockResult,
  type SellOrderLockResult,
  type AnyLockResult,
} from '../src/wallet';
import { OrderSide, OrderTokenType, OrderType } from '../src/sdk/types';
import { submitOrder as submitToOrderBook, checkOrderBookHealth, getOrderBook, getMarketPrice, checkFeeType, createOrderIntent, confirmOrderIntent } from '../src/services/orderBookApi';
import {
  buildBuyOrderLockTx,
  buildSellOrderLockTx,
  usdPriceToSatsPerToken,
  type CovenantOrderParams,
  type CovenantInfo,
} from '../src/services/covenantService';
import { savePendingCovenant, removePendingCovenant, getPendingCovenantCount } from '../src/services/pendingCovenantStore';

interface TradeFormProps {
  market: Market;
  relatedMarkets?: Market[];
  onNavigate?: (id: string) => void;
  onOpenInfo?: () => void;
  selectedSide?: OutcomeType;
  onSideChange?: (side: OutcomeType) => void;
  /** Market ID for order book (optional, uses market.id if not specified) */
  marketId?: string;
  /** YES token category (txid format) for checking holdings */
  yesTokenCategory?: string;
  /** NO token category (txid format) for checking holdings */
  noTokenCategory?: string;
  /** Initial mode from navigation (buy/sell) */
  initialMode?: 'buy' | 'sell';
}

const TradeForm: React.FC<TradeFormProps> = ({
  market,
  relatedMarkets = [],
  onNavigate,
  onOpenInfo,
  selectedSide = OutcomeType.YES,
  onSideChange,
  marketId,
  yesTokenCategory,
  noTokenCategory,
  initialMode,
}) => {
  // Wallet state
  const { isConnected, connect, isConnecting, address, balance, musdBalance, isLoadingMusdBalance, refreshMusdBalance } = useWallet();
  const { createAndSignOrder, isSigningOrder, signingError } = useOrderSigning();
  
  // Covenant locking for pending and active markets
  const { 
    isLocking, 
    lockStep, 
    lockError, 
    lockResult, 
    lockMusd, 
    lockBuyOrder,
    lockSellOrder,
    cancelActiveOrder,
    resetLockState,
    formatMusd,
    formatTokens,
    getMusdRequired,
    hasSufficientMusd,
    hasSufficientTokens,
  } = useCovenantLocking();
  
  // Order book server state
  const [orderBookOnline, setOrderBookOnline] = useState<boolean | null>(null);
  const [yesBestAsk, setYesBestAsk] = useState<number | null>(null);
  const [yesBestBid, setYesBestBid] = useState<number | null>(null);
  const [noBestAsk, setNoBestAsk] = useState<number | null>(null);
  const [noBestBid, setNoBestBid] = useState<number | null>(null);
  
  // Last traded prices from database (fallback when order book is empty)
  const [lastYesPrice, setLastYesPrice] = useState<number | null>(null);
  const [lastNoPrice, setLastNoPrice] = useState<number | null>(null);

  // Prices for all related markets (for multi-outcome tab display)
  const [allMarketPrices, setAllMarketPrices] = useState<Map<string, number>>(new Map());
  
  // Check order book health on mount
  useEffect(() => {
    checkOrderBookHealth().then(setOrderBookOnline);
  }, []);

  // Fetch order book prices and last traded prices
  const effectiveMarketId = marketId || market.id;

  // Log when market changes (for debugging multi-outcome markets)
  useEffect(() => {
    console.log('[TradeForm] Active market changed:', {
      marketId: effectiveMarketId,
      outcomeLabel: market.outcomeLabel,
      question: market.question,
      groupId: market.groupId,
      groupName: market.groupName,
    });
  }, [effectiveMarketId, market.outcomeLabel, market.question, market.groupId, market.groupName]);

  useEffect(() => {
    // Reset prices immediately when market changes to avoid stale data
    setLastYesPrice(null);
    setLastNoPrice(null);

    const fetchPrices = async () => {
      try {
        // Fetch last traded prices from database
        try {
          const marketPrice = await getMarketPrice(effectiveMarketId);
          // Always set prices (including null for markets with no trades)
          setLastYesPrice(marketPrice.yesPrice);
          setLastNoPrice(marketPrice.noPrice);
        } catch (err) {
          // Market price endpoint may not be available for all markets
        }
        
        // Fetch YES order book
        const yesBook = await getOrderBook(effectiveMarketId, 'YES');
        if (yesBook) {
          // Best ask is the lowest sell price (what you pay to buy)
          if (yesBook.asks && yesBook.asks.length > 0) {
            setYesBestAsk(parseFloat(yesBook.asks[0].price) / 100000000);
          } else {
            setYesBestAsk(null);
          }
          // Best bid is the highest buy price (what you get when selling)
          if (yesBook.bids && yesBook.bids.length > 0) {
            setYesBestBid(parseFloat(yesBook.bids[0].price) / 100000000);
          } else {
            setYesBestBid(null);
          }
        }
        
        // Fetch NO order book
        const noBook = await getOrderBook(effectiveMarketId, 'NO');
        if (noBook) {
          if (noBook.asks && noBook.asks.length > 0) {
            setNoBestAsk(parseFloat(noBook.asks[0].price) / 100000000);
          } else {
            setNoBestAsk(null);
          }
          if (noBook.bids && noBook.bids.length > 0) {
            setNoBestBid(parseFloat(noBook.bids[0].price) / 100000000);
          } else {
            setNoBestBid(null);
          }
        }
      } catch (err) {
        console.log('[TradeForm] Failed to fetch order book prices:', err);
      }
    };
    
    fetchPrices();
    // Refresh prices every 5 seconds
    const interval = setInterval(fetchPrices, 5000);
    return () => clearInterval(interval);
  }, [effectiveMarketId]);

  // Fetch prices for all related markets (for multi-outcome tab display)
  useEffect(() => {
    const fetchAllMarketPrices = async () => {
      const allMarketsToFetch = [market, ...relatedMarkets];
      if (allMarketsToFetch.length <= 1) return; // No need for single market

      const priceMap = new Map<string, number>();

      await Promise.all(
        allMarketsToFetch.map(async (m) => {
          try {
            const marketPrice = await getMarketPrice(m.id);
            if (marketPrice.yesPrice !== null) {
              priceMap.set(m.id, marketPrice.yesPrice);
            }
          } catch {
            // Price not available for this market
          }
        })
      );

      setAllMarketPrices(priceMap);
    };

    fetchAllMarketPrices();
    // Refresh every 10 seconds
    const interval = setInterval(fetchAllMarketPrices, 10000);
    return () => clearInterval(interval);
  }, [market.id, relatedMarkets]);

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

  const [mode, setMode] = useState<'buy' | 'sell'>(initialMode ?? 'buy');
  const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
  const [amount, setAmount] = useState<string>('');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [shares, setShares] = useState<string>('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Depth confirmation state — stores Phase 1 results while awaiting user confirmation
  const [depthConfirmation, setDepthConfirmation] = useState<{
    intent: any;
    signedOrder: any;
    effectiveTokenAmount: bigint;
    effectivePrice: bigint;
    tokenCategory: string;
    fillableShares: number;
    requestedShares: number;
    fillableMusd: string;
    requestedMusd: string;
  } | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Covenant state for secondary trading
  const [covenantInfo, setCovenantInfo] = useState<CovenantInfo | null>(null);
  const [isCreatingCovenant, setIsCreatingCovenant] = useState(false);
  const [showFeeModal, setShowFeeModal] = useState(false);
  
  // Pending market covenant lock result (for order submission)
  const [pendingLockResult, setPendingLockResult] = useState<CovenantLockResult | null>(null);
  
  // Active market covenant lock result (BuyOrder or SellOrder)
  const [activeLockResult, setActiveLockResult] = useState<BuyOrderLockResult | SellOrderLockResult | null>(null);
  
  // With instant market creation, all markets are immediately active
  // The yesTokenCategory/noTokenCategory should always be present
  const isActivatedMarket = true;
  
  // Legacy: pending markets no longer exist with instant creation
  const isPendingMarket = false;
  const requiresPendingCovenant = false; // No more MintingOrder covenants needed
  
  // Orphaned covenant count (for warning banner)
  const [orphanedCovenantCount, setOrphanedCovenantCount] = useState(0);
  useEffect(() => {
    if (address) {
      setOrphanedCovenantCount(getPendingCovenantCount(address));
    }
  }, [address]);

  // All orders require BuyOrder/SellOrder covenant locking for matching
  const requiresCovenant = true;

  // Use live order book price if available, fallback to last traded price, then market.prob, then 0.5
  // Buy: use ask price (what you pay), Sell: use bid price (what you get)
  const currentPrice = outcome === OutcomeType.YES
    ? (mode === 'buy' ? (yesBestAsk ?? lastYesPrice ?? market.probYes ?? 0.5) : (yesBestBid ?? lastYesPrice ?? market.probYes ?? 0.5))
    : (mode === 'buy' ? (noBestAsk ?? lastNoPrice ?? market.probNo ?? 0.5) : (noBestBid ?? lastNoPrice ?? market.probNo ?? 0.5));
  
  // Determine the source of the current price for display
  const getPriceSource = (): 'ask' | 'bid' | 'last' | 'est' => {
    if (outcome === OutcomeType.YES) {
      if (mode === 'buy') {
        if (yesBestAsk !== null) return 'ask';
        if (lastYesPrice !== null) return 'last';
        return 'est';
      } else {
        if (yesBestBid !== null) return 'bid';
        if (lastYesPrice !== null) return 'last';
        return 'est';
      }
    } else {
      if (mode === 'buy') {
        if (noBestAsk !== null) return 'ask';
        if (lastNoPrice !== null) return 'last';
        return 'est';
      } else {
        if (noBestBid !== null) return 'bid';
        if (lastNoPrice !== null) return 'last';
        return 'est';
      }
    }
  };
  
  const priceSource = getPriceSource();
  const priceSourceLabel = {
    ask: 'Ask',
    bid: 'Bid', 
    last: 'Last',
    est: 'Est',
  }[priceSource];
  
  // TOKEN_SCALE: 100,000 raw units = 1 share
  const TOKEN_SCALE = 100000;
  
  // Helper to get user's share holdings for the selected outcome
  const getUserSharesForOutcome = (): number => {
    if (!balance?.tokens) {
      return 0;
    }
    
    // Use the specific token category based on selected outcome
    const tokenCategory = outcome === OutcomeType.YES 
      ? (yesTokenCategory || market.tokenCategory)
      : (noTokenCategory || market.tokenCategory);
    
    if (!tokenCategory) {
      console.log('[TradeForm] No tokenCategory for outcome:', outcome);
      return 0;
    }
    
    const tokenHolding = balance.tokens.get(tokenCategory);
    // Convert from raw token units to shares (divide by TOKEN_SCALE)
    return tokenHolding ? Number(tokenHolding.fungible) / TOKEN_SCALE : 0;
  };
  
  // Market order calculations (different for buy vs sell)
  // Buy: input is MUSD, output is shares
  // Sell: input is shares, output is MUSD
  const marketPotentialReturn = amount 
    ? (mode === 'buy' 
        ? (parseFloat(amount) / currentPrice).toFixed(2)  // Buy: MUSD -> shares
        : (parseFloat(amount) * currentPrice).toFixed(2)) // Sell: shares -> MUSD
    : '0.00';
  const marketPotentialProfit = amount 
    ? (mode === 'buy'
        ? (parseFloat(marketPotentialReturn) - parseFloat(amount)).toFixed(2)
        : (parseFloat(amount) - parseFloat(marketPotentialReturn)).toFixed(2)) // Sell profit = shares sold - MUSD received (negative since you're selling)
    : '0.00';
  const marketRoi = amount 
    ? (mode === 'buy'
        ? (((parseFloat(marketPotentialReturn) - parseFloat(amount)) / parseFloat(amount)) * 100).toFixed(0)
        : (((1 - currentPrice) / currentPrice) * 100).toFixed(0)) // Sell ROI based on price
    : '0';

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

  // Check if market order is possible (liquidity exists on relevant side)
  const hasLiquidityForMarketOrder = (): boolean => {
    if (mode === 'buy') {
      // Need asks (sellers) to buy from
      return outcome === OutcomeType.YES ? yesBestAsk !== null : noBestAsk !== null;
    } else {
      // Need bids (buyers) to sell to
      return outcome === OutcomeType.YES ? yesBestBid !== null : noBestBid !== null;
    }
  };
  const canPlaceMarketOrder = hasLiquidityForMarketOrder();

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

  // Helper to get display price for a market (from fetched prices or fallback to probYes)
  const getDisplayPrice = (m: Market): string => {
    // For current market, use lastYesPrice if available
    if (m.id === market.id && lastYesPrice !== null) {
      return `${Math.round(lastYesPrice * 100)}%`;
    }
    // For any market, check allMarketPrices map
    const price = allMarketPrices.get(m.id);
    if (price !== undefined) {
      return `${Math.round(price * 100)}%`;
    }
    // Fallback to probYes if available
    if (m.probYes !== null) {
      return `${Math.round(m.probYes * 100)}%`;
    }
    return '-';
  };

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
    console.log('[TradeForm] handleTrade called', { orderType, amount, limitPrice, shares, isConnected, address });
    
    if (!isConnected || !address) {
      console.log('[TradeForm] Not connected');
      setSubmitError('Please connect your wallet first');
      return;
    }
    
    // Validate inputs based on order type
    if (orderType === 'market' && !amount) {
      console.log('[TradeForm] Market order validation failed: no amount');
      setSubmitError('Please enter an amount');
      return;
    }
    if (orderType === 'limit' && (!limitPrice || !shares)) {
      console.log('[TradeForm] Limit order validation failed:', { limitPrice, shares });
      setSubmitError('Please enter limit price and shares');
      return;
    }
    
    // Validate limit price range (0.01 to 0.99)
    if (orderType === 'limit') {
      const priceNum = parseFloat(limitPrice);
      if (priceNum < 0.01 || priceNum > 0.99) {
        console.log('[TradeForm] Limit price out of range:', priceNum);
        setSubmitError('Limit price must be between $0.01 and $0.99');
        return;
      }
    }
    
    // Validate sell orders - user must have shares to sell
    if (mode === 'sell') {
      // For both market and limit sell orders, the input is now in shares
      const sharesToSell = orderType === 'market' 
        ? parseFloat(amount)  // Market sell: amount is in shares
        : parseFloat(shares); // Limit sell: shares field
      
      // Check if user has any tokens for this market
      const userShares = getUserSharesForOutcome();
      
      if (userShares <= 0) {
        console.log('[TradeForm] No shares to sell');
        setSubmitError(`You don't own any ${outcome} shares to sell`);
        return;
      }
      
      if (sharesToSell > userShares) {
        console.log('[TradeForm] Not enough shares to sell:', { sharesToSell, userShares });
        setSubmitError(`You only have ${userShares.toLocaleString()} shares. Cannot sell ${sharesToSell.toLocaleString()}`);
        return;
      }
    }

    // Check order book server status
    if (orderBookOnline === false) {
      console.log('[TradeForm] Order book offline');
      setSubmitError('Order book server is offline. Start with: npm run orderbook');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // Calculate values based on order type
      let amountValue: bigint;
      let priceValue: bigint;
      
      if (orderType === 'market') {
        // Market order: use amount and current market price
        // For BUY: amount is MUSD, need to convert to shares
        // For SELL: amount is already in shares
        if (mode === 'buy') {
          // Buy: amount is MUSD, convert to shares using current price
          amountValue = BigInt(Math.floor((parseFloat(amount) / currentPrice) * 100000));
        } else {
          // Sell: amount is already shares
          amountValue = BigInt(Math.floor(parseFloat(amount) * 100000));
        }
        priceValue = BigInt(Math.floor(currentPrice * 100000000)); // Price in sats
      } else {
        // Limit order: use shares and limit price (same for buy/sell)
        amountValue = BigInt(Math.floor(parseFloat(shares) * 100000));
        priceValue = BigInt(Math.floor(parseFloat(limitPrice) * 100000000));
      }

      const effectiveMarketId = marketId || market.id;

      // Create and sign the order
      const signedOrder = await createAndSignOrder({
        marketId: effectiveMarketId,
        tokenCategory: market.tokenCategory || market.id,
        tokenType: outcome === OutcomeType.YES ? OrderTokenType.YES : OrderTokenType.NO,
        side: mode === 'buy' ? OrderSide.Buy : OrderSide.Sell,
        amount: amountValue,
        price: priceValue,
        orderType: orderType === 'market' ? OrderType.Market : OrderType.Limit,
      });

      // Build request payload
      const orderPayload: any = {
        marketId: effectiveMarketId,
        side: signedOrder.side,
        tokenType: signedOrder.tokenType,
        amount: signedOrder.amount.toString(),
        price: signedOrder.price.toString(),
        expiry: Number(signedOrder.expiry), // Convert BigInt to number
        nonce: signedOrder.nonce.toString(),
        makerPk: signedOrder.makerPk || signedOrder.maker, // Use pubkey from wallet if available, else address
        maker: signedOrder.maker,
        signature: signedOrder.signature,
      };
      
      // Add covenant info for pending market orders (MintingOrder)
      if (pendingLockResult && requiresPendingCovenant) {
        orderPayload.lockTxid = pendingLockResult.lockTxid;
        orderPayload.lockVout = pendingLockResult.lockVout;
        orderPayload.covenantAddress = pendingLockResult.covenantAddress;
        orderPayload.covenantType = 'minting';
        console.log('[TradeForm] Adding MintingOrder covenant proof to order:', {
          lockTxid: pendingLockResult.lockTxid,
          lockVout: pendingLockResult.lockVout,
          covenantAddress: pendingLockResult.covenantAddress,
        });
      }
      
      // Add covenant info for active market orders (BuyOrder/SellOrder)
      if (activeLockResult && requiresCovenant) {
        orderPayload.lockTxid = activeLockResult.lockTxid;
        orderPayload.lockVout = activeLockResult.lockVout;
        orderPayload.covenantAddress = activeLockResult.covenantAddress;
        orderPayload.covenantType = activeLockResult.covenantType;
        // Add covenant parameters needed for MUSD collection during distribution
        orderPayload.makerPkh = activeLockResult.covenantParams.makerPkh;
        orderPayload.covenantPrice = activeLockResult.covenantParams.pricePerToken;
        orderPayload.covenantTokenCategory = activeLockResult.covenantParams.tokenCategory;
        console.log(`[TradeForm] Adding ${activeLockResult.covenantType} covenant proof to order:`, {
          lockTxid: activeLockResult.lockTxid,
          lockVout: activeLockResult.lockVout,
          covenantAddress: activeLockResult.covenantAddress,
          covenantType: activeLockResult.covenantType,
          makerPkh: activeLockResult.covenantParams.makerPkh,
          covenantPrice: activeLockResult.covenantParams.pricePerToken,
          covenantTokenCategory: activeLockResult.covenantParams.tokenCategory,
        });
      }
      
      console.log('[TradeForm] ========== SUBMITTING ORDER ==========');
      console.log('[TradeForm] Market:', {
        id: effectiveMarketId,
        outcomeLabel: market.outcomeLabel,
        groupName: market.groupName,
      });
      console.log('[TradeForm] Order:', {
        side: mode,
        tokenType: outcome,
        amount: signedOrder.amount,
        price: signedOrder.price,
      });
      console.log('[TradeForm] Signed order:', signedOrder);
      console.log('[TradeForm] activeLockResult:', activeLockResult);
      console.log('[TradeForm] requiresCovenant:', requiresCovenant);
      console.log('[TradeForm] Has covenant fields:', !!(orderPayload.lockTxid && orderPayload.lockVout !== undefined));
      console.log('[TradeForm] Submitting order payload:', JSON.stringify(orderPayload, null, 2));
      console.log('[TradeForm] ======================================');

      // Submit to order book API
      const result = await submitToOrderBook(orderPayload);

      setSubmitSuccess(true);
      // Clear form
      setAmount('');
      setLimitPrice('');
      setShares('');
      setPendingLockResult(null);
      setActiveLockResult(null);
      resetLockState();
      console.log('[TradeForm] Order submitted:', result.orderId);
      
      if (result.matches && result.matches.length > 0) {
        console.log('[TradeForm] Matches found:', result.matches.length);
      }
    } catch (error: any) {
      console.error('[TradeForm] Trade failed:', error);
      setSubmitError(error.message || 'Trade failed');
    } finally {
      setIsSubmitting(false);
    }
  };
  
  // Handle canceling a covenant lock (reclaim MUSD)
  const handleCancelCovenant = async () => {
    if (!pendingLockResult) {
      return;
    }
    
    // For now, just clear the lock result and reset state
    // The actual cancel transaction would be handled by the useCovenantLocking hook
    // but that requires the covenant unlock functionality which is complex
    // Users can use a dedicated "My Orders" page to cancel covenant-locked orders
    setPendingLockResult(null);
    resetLockState();
    setSubmitError('To reclaim MUSD from the covenant, use the blockchain explorer or wait for the order to be cancelled.');
  };
  
  // Handle covenant locking for pending markets (MintingOrder)
  const handleLockCovenant = async () => {
    if (!isConnected || !address) {
      setSubmitError('Please connect your wallet first');
      return;
    }
    
    try {
      // Calculate values
      const tokenAmount = BigInt(Math.floor(parseFloat(shares) * 100000)); // TOKEN_SCALE
      const priceValue = BigInt(Math.floor(parseFloat(limitPrice) * 100000000)); // PRICE_SCALE
      
      // Sign a message to get the public key
      const signedOrder = await createAndSignOrder({
        marketId: effectiveMarketId,
        tokenCategory: market.tokenCategory || market.id,
        tokenType: outcome === OutcomeType.YES ? OrderTokenType.YES : OrderTokenType.NO,
        side: OrderSide.Buy,
        amount: tokenAmount,
        price: priceValue,
        orderType: OrderType.Limit,
      });
      
      if (!signedOrder.makerPk) {
        throw new Error('Could not get public key from wallet');
      }
      
      // Lock the MUSD in MintingOrder covenant
      console.log('[TradeForm] Locking MUSD in MintingOrder covenant...');
      const result = await lockMusd({
        tokenAmount,
        pricePerToken: priceValue,
        makerPublicKey: signedOrder.makerPk,
      });
      
      if (result) {
        setPendingLockResult(result);
        console.log('[TradeForm] MintingOrder MUSD locked successfully:', result);
      }
    } catch (error: any) {
      console.error('[TradeForm] Covenant locking failed:', error);
      setSubmitError(error.message || 'Failed to lock MUSD');
    }
  };
  
  // Handle atomic lock+submit for active market limit orders (intent → lock → confirm)
  const handlePlaceActiveOrder = async () => {
    if (!isConnected || !address) {
      setSubmitError('Please connect your wallet first');
      return;
    }

    const tokenCategory = outcome === OutcomeType.YES ? yesTokenCategory : noTokenCategory;
    if (!tokenCategory) {
      setSubmitError('Token category not available');
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // Calculate token amount and price based on order type
      const isMarketOrder = orderType === 'market';
      const tokenAmount = isMarketOrder
        ? (mode === 'buy'
          ? BigInt(Math.floor((parseFloat(amount) / currentPrice) * 100000))  // Market BUY: MUSD → tokens
          : BigInt(Math.floor(parseFloat(amount) * 100000)))                   // Market SELL: already tokens
        : BigInt(Math.floor(parseFloat(shares) * 100000)); // Limit: shares in TOKEN_SCALE
      const priceValue = isMarketOrder
        ? BigInt(Math.floor(currentPrice * 100000000))     // Market: use current market price
        : BigInt(Math.floor(parseFloat(limitPrice) * 100000000)); // Limit: PRICE_SCALE

      // Step 1: Sign to get public key
      console.log('[TradeForm] Step 1: Creating and signing order...');
      const signedOrder = await createAndSignOrder({
        marketId: effectiveMarketId,
        tokenCategory,
        tokenType: outcome === OutcomeType.YES ? OrderTokenType.YES : OrderTokenType.NO,
        side: mode === 'buy' ? OrderSide.Buy : OrderSide.Sell,
        amount: tokenAmount,
        price: priceValue,
        orderType: isMarketOrder ? OrderType.Market : OrderType.Limit,
      });

      if (!signedOrder.makerPk) {
        throw new Error('Could not get public key from wallet');
      }

      // Step 2: Create intent (atomically determines fee type)
      console.log('[TradeForm] Step 2: Creating order intent...');
      const normalizedTokenType = outcome === OutcomeType.YES ? 'yes' : 'no';
      const intent = await createOrderIntent({
        marketId: effectiveMarketId,
        side: mode === 'buy' ? 'buy' : 'sell',
        tokenType: normalizedTokenType as 'yes' | 'no',
        amount: tokenAmount.toString(),
        price: priceValue.toString(),
        maker: address,
        makerPk: signedOrder.makerPk,
        orderType: isMarketOrder ? 'market' : 'limit',
        // Pass MUSD budget for market BUY so depth computation respects spending limit
        musdBudget: isMarketOrder && mode === 'buy'
          ? BigInt(Math.floor(parseFloat(amount) * 1000000)).toString()
          : undefined,
      });
      console.log(`[TradeForm] Intent created: ${intent.intentId} (feeType=${intent.feeType}, requiredMusd=${intent.requiredMusd})`);

      // For market orders, use depth-adjusted values from intent
      const effectiveTokenAmount = intent.fillableTokens
        ? BigInt(intent.fillableTokens)
        : tokenAmount;
      const effectivePrice = intent.worstFillPrice
        ? BigInt(intent.worstFillPrice)
        : priceValue;

      // Zero-depth check: no orders available at all
      if (isMarketOrder && intent.fillableTokens && BigInt(intent.fillableTokens) === 0n) {
        setSubmitError('No orders available to fill your market order.');
        setIsSubmitting(false);
        return;
      }

      // Depth-limited warning: market order exceeds available liquidity
      if (isMarketOrder && intent.fillableTokens) {
        const fillableShares = Number(intent.fillableTokens) / 100000;
        const requestedShares = Number(tokenAmount) / 100000;
        if (fillableShares < requestedShares) {
          const fillableMusd = (Number(intent.requiredMusd) / 1000000).toFixed(2);
          const requestedMusd = parseFloat(amount).toFixed(2);
          console.log(`[TradeForm] Market order depth limited: ${fillableShares} of ${requestedShares} shares fillable`);

          // Show inline confirmation UI instead of window.confirm (Chrome suppresses it when tab is not focused)
          setDepthConfirmation({
            intent, signedOrder, effectiveTokenAmount, effectivePrice,
            tokenCategory, fillableShares, requestedShares,
            fillableMusd, requestedMusd,
          });
          return; // Keep isSubmitting=true so form stays locked
        }
      }

      // Continue to Phase 2 (covenant lock + confirm)
      await continueAfterDepthCheck(intent, signedOrder, effectiveTokenAmount, effectivePrice, tokenCategory);
    } catch (error: any) {
      console.error('[TradeForm] Atomic lock+submit failed:', error);
      setSubmitError(error.message || `Failed to place ${mode} order`);
      setIsSubmitting(false);
    }
  };

  // Phase 2: Lock covenant + confirm intent (shared between direct flow and depth confirmation)
  const continueAfterDepthCheck = async (
    intent: any,
    signedOrder: any,
    effectiveTokenAmount: bigint,
    effectivePrice: bigint,
    tokenCategory: string,
  ) => {
    try {
      // Step 3: Lock covenant with exact amount from intent
      if (!market.walletPublicKeyHash) {
        console.warn('[TradeForm] WARNING: market.walletPublicKeyHash is not set, using global coordinator fallback');
      }
      let lockResult: BuyOrderLockResult | SellOrderLockResult;
      if (mode === 'buy') {
        console.log(`[TradeForm] Step 3: Locking ${intent.requiredMusd} MUSD in BuyOrder covenant...`);
        const result = await lockBuyOrder({
          tokenAmount: effectiveTokenAmount,
          pricePerToken: effectivePrice,
          makerPublicKey: signedOrder.makerPk,
          tokenCategory,
          coordinatorPkh: market.walletPublicKeyHash,
          feeType: intent.feeType,
        });
        if (!result) throw new Error('Failed to lock MUSD in covenant');
        lockResult = result;
        console.log('[TradeForm] BuyOrder MUSD locked:', result.lockTxid);
      } else {
        console.log('[TradeForm] Step 3: Locking tokens in SellOrder covenant...');
        const result = await lockSellOrder({
          tokenAmount: effectiveTokenAmount,
          pricePerToken: effectivePrice,
          makerPublicKey: signedOrder.makerPk,
          tokenCategory,
          coordinatorPkh: market.walletPublicKeyHash,
        });
        if (!result) throw new Error('Failed to lock tokens in covenant');
        lockResult = result;
        console.log('[TradeForm] SellOrder tokens locked:', result.lockTxid);
      }

      // Safety net: persist lock data to localStorage before submitting
      savePendingCovenant(address, {
        lockTxid: lockResult.lockTxid,
        lockVout: lockResult.lockVout,
        covenantAddress: lockResult.covenantAddress,
        covenantType: lockResult.covenantType as 'buy' | 'sell',
        covenantParams: lockResult.covenantParams,
        marketId: effectiveMarketId,
        marketQuestion: market.question,
        tokenType: outcome === OutcomeType.YES ? 'YES' : 'NO',
        amount: effectiveTokenAmount.toString(),
        musdLocked: 'musdLocked' in lockResult ? lockResult.musdLocked?.toString() : undefined,
        timestamp: Date.now(),
      });

      // Step 4: Confirm intent with covenant proof
      console.log(`[TradeForm] Step 4: Confirming intent ${intent.intentId}...`);
      const confirmation = await confirmOrderIntent(intent.intentId, {
        lockTxid: lockResult.lockTxid,
        lockVout: lockResult.lockVout,
        covenantAddress: lockResult.covenantAddress,
        covenantType: lockResult.covenantType as 'buy' | 'sell',
        makerPkh: lockResult.covenantParams.makerPkh,
        covenantTokenCategory: lockResult.covenantParams.tokenCategory,
        signature: signedOrder.signature as string,
        nonce: signedOrder.nonce.toString(),
        expiry: Number(signedOrder.expiry),
      });

      console.log(`[TradeForm] Order placed successfully: ${confirmation.orderId} (status: ${confirmation.status})`);
      if (confirmation.mintingMatches && confirmation.mintingMatches.length > 0) {
        console.log(`[TradeForm] ${confirmation.mintingMatches.length} minting match(es) executed`);
      }
      if (confirmation.secondaryMatches && confirmation.secondaryMatches.length > 0) {
        console.log(`[TradeForm] ${confirmation.secondaryMatches.length} secondary match(es) executed`);
      }

      // Order submitted successfully — remove from safety net
      removePendingCovenant(address, lockResult.lockTxid, lockResult.lockVout);
      setOrphanedCovenantCount(getPendingCovenantCount(address));

      setSubmitSuccess(true);
      setAmount('');
      setLimitPrice('');
      setShares('');
      setActiveLockResult(null);
      resetLockState();
    } catch (error: any) {
      console.error('[TradeForm] Atomic lock+submit failed:', error);
      setSubmitError(error.message || `Failed to place ${mode} order`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Depth confirmation handlers
  const handleDepthConfirm = async () => {
    if (!depthConfirmation) return;
    const { intent, signedOrder, effectiveTokenAmount, effectivePrice, tokenCategory } = depthConfirmation;
    setDepthConfirmation(null);
    await continueAfterDepthCheck(intent, signedOrder, effectiveTokenAmount, effectivePrice, tokenCategory);
  };

  const handleDepthCancel = () => {
    setDepthConfirmation(null);
    setIsSubmitting(false);
  };

  // Determine button state and text
  const isLoading = isSigningOrder || isSubmitting || isConnecting || isLocking;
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
    // For limit orders, show "Place Buy/Sell Order" since we're placing an order, not executing immediately
    if (orderType === 'limit') {
      return `Place ${mode === 'buy' ? 'Buy' : 'Sell'} Order`;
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
                       ({getDisplayPrice(market)})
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
                             console.log('[TradeForm] Switching submarket (dropdown):', {
                               from: { id: market.id, outcomeLabel: market.outcomeLabel },
                               to: { id: m.id, outcomeLabel: m.outcomeLabel },
                             });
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
                             <span className="font-mono text-slate-400">{getDisplayPrice(m)}</span>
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
                    onClick={() => {
                      console.log('[TradeForm] Switching submarket:', {
                        from: { id: market.id, outcomeLabel: market.outcomeLabel },
                        to: { id: m.id, outcomeLabel: m.outcomeLabel },
                      });
                      onNavigate?.(m.id);
                    }}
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
                          {getDisplayPrice(m)}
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

        {/* Orphaned covenant warning */}
        {orphanedCovenantCount > 0 && (
          <div className="mb-4 p-3 bg-amber-900/20 border border-amber-700/30 rounded-lg">
            <div className="flex items-center gap-2 text-amber-400 text-sm">
              <AlertCircle size={16} className="shrink-0" />
              <span>
                You have {orphanedCovenantCount} locked covenant{orphanedCovenantCount > 1 ? 's' : ''} not yet submitted.{' '}
                <a href="/portfolio" className="underline hover:text-amber-300">
                  View in Portfolio
                </a>
              </span>
            </div>
          </div>
        )}

        {/* Buy/Sell Tabs with Order Type */}
        <div className="flex items-center justify-between mb-5">
          {/* Buy/Sell Toggle */}
          <div className="flex bg-slate-900 rounded-lg p-1">
            <button 
              onClick={() => { setMode('buy'); setAmount(''); }}
              className={`px-5 text-sm font-medium py-1.5 rounded-md transition-all ${mode === 'buy' ? 'bg-slate-700 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
            >
              Buy
            </button>
            <button 
              onClick={() => { setMode('sell'); setAmount(''); }}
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
        <div className="flex gap-3 mb-4">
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
              {/* Buy: show ask price, Sell: show bid price. Fallback to last traded price */}
              {mode === 'buy' 
                ? (yesBestAsk !== null 
                    ? `Ask $${yesBestAsk.toFixed(2)}` 
                    : (lastYesPrice !== null ? `Last $${lastYesPrice.toFixed(2)}` : '—'))
                : (yesBestBid !== null 
                    ? `Bid $${yesBestBid.toFixed(2)}` 
                    : (lastYesPrice !== null ? `Last $${lastYesPrice.toFixed(2)}` : '—'))}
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
              {mode === 'buy'
                ? (noBestAsk !== null 
                    ? `Ask $${noBestAsk.toFixed(2)}` 
                    : (lastNoPrice !== null ? `Last $${lastNoPrice.toFixed(2)}` : '—'))
                : (noBestBid !== null 
                    ? `Bid $${noBestBid.toFixed(2)}` 
                    : (lastNoPrice !== null ? `Last $${lastNoPrice.toFixed(2)}` : '—'))}
            </span>
          </button>
        </div>
        
        {/* Liquidity Warning */}
        {(() => {
          const yesHasLiquidity = mode === 'buy' ? yesBestAsk !== null : yesBestBid !== null;
          const noHasLiquidity = mode === 'buy' ? noBestAsk !== null : noBestBid !== null;
          const selectedHasLiquidity = outcome === OutcomeType.YES ? yesHasLiquidity : noHasLiquidity;
          const hasAnyLastPrice = lastYesPrice !== null || lastNoPrice !== null;
          const isFreshMarket = !yesHasLiquidity && !noHasLiquidity && !hasAnyLastPrice;
          
          // Fresh market - no trades yet
          if (isFreshMarket) {
            return (
              <div className="mb-4 px-3 py-2.5 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                <div className="flex items-start gap-2">
                  <Info size={14} className="text-blue-400 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-blue-300">
                    <p className="font-medium">New Market — No Trades Yet</p>
                    <p className="text-blue-400/80 mt-1">
                      {orderType === 'market' ? (
                        <>
                          <button 
                            type="button" 
                            onClick={() => setOrderType('limit')} 
                            className="underline hover:text-white font-medium"
                          >
                            Place a limit order
                          </button>
                          {' '}to set the first price.
                        </>
                      ) : (
                        'Set your price with a limit order to start trading.'
                      )}
                    </p>
                  </div>
                </div>
              </div>
            );
          }
          
          // Has last price but no current liquidity
          if (!selectedHasLiquidity && hasAnyLastPrice) {
            return (
              <div className="mb-4 px-3 py-2 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <div className="flex items-start gap-2">
                  <Info size={14} className="text-amber-400 mt-0.5 flex-shrink-0" />
                  <div className="text-xs text-amber-300">
                    <p className="font-medium">Low liquidity</p>
                    <p className="text-amber-400/80 mt-1">
                      Price shown is from last trade. There are no {mode === 'buy' ? 'sellers' : 'buyers'} in the orderbook.{' '}
                      {orderType === 'market' && (
                        <button 
                          type="button" 
                          onClick={() => setOrderType('limit')} 
                          className="underline hover:text-white"
                        >
                          Use a limit order
                        </button>
                      )}
                      {orderType === 'market' ? ' to set your price.' : ''}
                    </p>
                  </div>
                </div>
              </div>
            );
          }
          return null;
        })()}

        {/* Input Fields - differ based on order type */}
        {orderType === 'market' ? (
          // Market Order: Amount input (MUSD for buy, Shares for sell)
          <div className="mb-4">
            <div className="flex justify-between text-xs text-slate-400 mb-1.5">
              <span>{mode === 'buy' ? 'Amount (MUSD)' : 'Shares to Sell'}</span>
              <span className="flex items-center gap-1 cursor-pointer hover:text-bch-green" onClick={refreshMusdBalance}>
                <Wallet size={10} /> {mode === 'buy' 
                  ? (isLoadingMusdBalance 
                      ? 'Loading...' 
                      : (musdBalance !== null 
                          ? `Bal: ${formatMusd(musdBalance)} MUSD` 
                          : 'Bal: — MUSD'))
                  : `Holdings: ${getUserSharesForOutcome().toLocaleString()}`}
              </span>
            </div>
            <div className="relative">
              <input 
                type="number" 
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={mode === 'buy' ? '0.00' : '0'}
                disabled={isLoading}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg py-3 px-4 text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green disabled:opacity-50"
              />
              <button 
                onClick={() => {
                  if (mode === 'sell') {
                    // Set to max shares owned
                    const maxShares = getUserSharesForOutcome();
                    setAmount(maxShares.toString());
                  }
                }}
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
                  {priceSourceLabel}: ${currentPrice.toFixed(2)}
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                <input 
                  type="text"
                  inputMode="decimal"
                  value={limitPrice}
                  onChange={(e) => {
                    // Allow only valid decimal input (digits and one dot)
                    const val = e.target.value.replace(',', '.'); // Convert comma to dot
                    if (val === '' || /^[0-9]*\.?[0-9]*$/.test(val)) {
                      setLimitPrice(val);
                    }
                  }}
                  onBlur={(e) => {
                    // Clamp value between 0.01 and 0.99 on blur
                    const val = e.target.value.replace(',', '.');
                    if (val === '') return;
                    const num = parseFloat(val);
                    if (!isNaN(num)) {
                      if (num < 0.01) setLimitPrice('0.01');
                      else if (num > 0.99) setLimitPrice('0.99');
                      else setLimitPrice(num.toString()); // Normalize format
                    }
                  }}
                  placeholder="0.01 - 0.99"
                  disabled={isLoading}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg py-3 pl-8 pr-4 text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green disabled:opacity-50"
                />
              </div>
            </div>

            {/* Shares Input */}
            <div>
              <div className="flex justify-between text-xs text-slate-400 mb-1.5">
                <span>{mode === 'buy' ? 'Shares' : 'Shares to Sell'}</span>
                <span className="flex items-center gap-1 cursor-pointer hover:text-bch-green" onClick={refreshMusdBalance}>
                  <Wallet size={10} /> {mode === 'buy' 
                    ? (isLoadingMusdBalance 
                        ? 'Loading...' 
                        : (musdBalance !== null 
                            ? `Bal: ${formatMusd(musdBalance)} MUSD` 
                            : 'Bal: — MUSD'))
                    : `Holdings: ${getUserSharesForOutcome().toLocaleString()}`}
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
                {mode === 'sell' && (
                  <button 
                    onClick={() => setShares(getUserSharesForOutcome().toString())}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-bch-green bg-bch-green/10 px-2 py-1 rounded hover:bg-bch-green/20 disabled:opacity-50"
                    disabled={isLoading}
                  >
                    MAX
                  </button>
                )}
              </div>
            </div>

            {/* Total Cost/Value Display */}
            {limitPrice && shares && (
              <div className="bg-slate-900/50 rounded-lg px-4 py-3 border border-slate-700/50">
                <div className="flex justify-between text-sm">
                  <span className="text-slate-400">{mode === 'buy' ? 'Total Cost' : 'Total Value'}</span>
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
                <span className="text-slate-400">{mode === 'buy' ? 'Est. Shares' : 'Est. Return'}</span>
                <span className="text-white font-medium">
                  {mode === 'buy' ? marketPotentialReturn : `${marketPotentialReturn} MUSD`}
                </span>
              </div>
              {mode === 'buy' && (
                <div className="flex justify-between pt-2 border-t border-slate-700">
                  <span className="text-slate-400">Potential Return</span>
                  <span className="text-bch-green font-medium">
                    +{marketPotentialProfit} MUSD ({marketRoi}%)
                  </span>
                </div>
              )}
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
              {mode === 'buy' && (
                <div className="flex justify-between pt-2 border-t border-slate-700">
                  <span className="text-slate-400">Potential Profit</span>
                  <span className="text-bch-green font-medium">
                    +{limitPotentialProfit} MUSD ({limitRoi}%)
                  </span>
                </div>
              )}
              {mode === 'sell' && limitPrice && shares && (
                <div className="flex justify-between pt-2 border-t border-slate-700">
                  <span className="text-slate-400">You Receive</span>
                  <span className="text-white font-medium">
                    {limitTotalCost} MUSD
                  </span>
                </div>
              )}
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

        {/* Depth-Limited Confirmation (inline, replaces window.confirm) */}
        {depthConfirmation && (
          <div className="mb-4 p-4 bg-amber-900/20 border border-amber-700/50 rounded-lg">
            <div className="flex items-start gap-2 mb-3">
              <AlertCircle className="text-amber-400 flex-shrink-0 mt-0.5" size={16} />
              <div className="text-sm">
                <p className="text-amber-300 font-medium">Insufficient liquidity</p>
                <p className="text-slate-300 mt-1">
                  Only {depthConfirmation.fillableShares} of {depthConfirmation.requestedShares.toFixed(1)} shares available.
                  You&apos;ll spend ~{depthConfirmation.fillableMusd} MUSD instead of {depthConfirmation.requestedMusd} MUSD.
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={handleDepthConfirm}
                className="flex-1 py-2 px-3 bg-bch-green/20 border border-bch-green/50 rounded-lg text-bch-green text-sm font-medium hover:bg-bch-green/30 transition-colors">
                Continue with partial fill
              </button>
              <button onClick={handleDepthCancel}
                className="flex-1 py-2 px-3 bg-slate-700/50 border border-slate-600/50 rounded-lg text-slate-300 text-sm font-medium hover:bg-slate-700 transition-colors">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Limit Order Info - Different for pending vs activated markets */}
        {orderType === 'limit' && (
          <div className={`mb-3 p-3 rounded-lg ${
            requiresCovenant 
              ? 'bg-emerald-500/10 border border-emerald-500/30' 
              : (requiresPendingCovenant 
                  ? 'bg-amber-500/10 border border-amber-500/30'
                  : 'bg-blue-500/10 border border-blue-500/30')
          }`}>
            <div className="flex items-start gap-2">
              {requiresCovenant ? (
                <Lock size={14} className="text-emerald-400 mt-0.5 flex-shrink-0" />
              ) : requiresPendingCovenant ? (
                <Lock size={14} className="text-amber-400 mt-0.5 flex-shrink-0" />
              ) : (
                <Info size={14} className="text-blue-400 mt-0.5 flex-shrink-0" />
              )}
              <div className={`text-xs flex-1 ${
                requiresCovenant 
                  ? 'text-emerald-300' 
                  : (requiresPendingCovenant ? 'text-amber-300' : 'text-blue-300')
              }`}>
                <p className="font-medium">
                  {requiresCovenant 
                    ? (mode === 'buy' ? 'Covenant-Locked Buy Order' : 'Covenant-Locked Sell Order')
                    : (requiresPendingCovenant ? 'Covenant-Locked Order' : 'Pre-Activation Order')}
                </p>
                <p className={`mt-1 ${
                  requiresCovenant 
                    ? 'text-emerald-400/80' 
                    : (requiresPendingCovenant ? 'text-amber-400/80' : 'text-blue-400/80')
                }`}>
                  {requiresCovenant 
                    ? (mode === 'buy' 
                        ? 'MUSD must be locked on-chain before your order can be submitted. This enables trustless atomic swaps.'
                        : 'Tokens must be locked on-chain before your order can be submitted. This enables trustless atomic swaps.')
                    : (requiresPendingCovenant
                        ? 'MUSD must be locked on-chain before your order can be submitted. This prevents ghost orders.'
                        : 'Your order will be stored until the market activates on first complementary trade.')
                  }
                </p>
              </div>
            </div>
          </div>
        )}
        
        {/* Covenant Locking Status for Pending Markets */}
        {requiresPendingCovenant && (
          <div className="mb-3">
            {/* Show lock button if not locked yet */}
            {!pendingLockResult && !isLocking && limitPrice && shares && (
              <div className="p-3 bg-slate-800/50 border border-slate-700 rounded-lg">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-white font-medium">Step 1: Lock MUSD</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Lock {formatMusd(getMusdRequired(
                        BigInt(Math.floor(parseFloat(shares) * 100000)),
                        BigInt(Math.floor(parseFloat(limitPrice) * 100000000))
                      ))} MUSD in covenant
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={handleLockCovenant}
                    disabled={!hasSufficientMusd(
                      BigInt(Math.floor(parseFloat(shares || '0') * 100000)),
                      BigInt(Math.floor(parseFloat(limitPrice || '0') * 100000000))
                    )}
                  >
                    <Lock size={14} className="mr-1" />
                    Lock MUSD
                  </Button>
                </div>
                {musdBalance !== null && !hasSufficientMusd(
                  BigInt(Math.floor(parseFloat(shares || '0') * 100000)),
                  BigInt(Math.floor(parseFloat(limitPrice || '0') * 100000000))
                ) && (
                  <p className="text-xs text-rose-400 mt-2">
                    Insufficient MUSD. You have {formatMusd(musdBalance)} MUSD.
                  </p>
                )}
              </div>
            )}
            
            {/* Show locking progress */}
            {isLocking && (
              <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-lg">
                <div className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin text-blue-400" />
                  <div>
                    <p className="text-sm text-blue-300 font-medium">{LOCK_STEP_LABELS[lockStep]}</p>
                    {lockStep === 'signing' && (
                      <p className="text-xs text-blue-400/80 mt-1">Approve the transaction in your wallet</p>
                    )}
                  </div>
                </div>
              </div>
            )}
            
            {/* Show lock error */}
            {lockError && !isLocking && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg">
                <div className="flex items-center gap-2">
                  <AlertCircle size={14} className="text-rose-400 flex-shrink-0" />
                  <p className="text-xs text-rose-300">{lockError}</p>
                </div>
                <button 
                  onClick={resetLockState}
                  className="text-xs text-rose-400 underline mt-2"
                >
                  Try again
                </button>
              </div>
            )}
            
            {/* Show locked status */}
            {pendingLockResult && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <Check size={16} className="text-emerald-400" />
                    <div>
                      <p className="text-sm text-emerald-300 font-medium">MUSD Locked</p>
                      <p className="text-xs text-emerald-400/80 mt-1">
                        {formatMusd(pendingLockResult.musdLocked)} MUSD locked • Step 2: Submit order
                      </p>
                    </div>
                  </div>
                  <a
                    href={`https://chipnet.chaingraph.cash/tx/${pendingLockResult.lockTxid}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                  >
                    View TX <ExternalLink size={10} />
                  </a>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-emerald-500/20">
                  <p className="text-xs text-emerald-400/60">
                    Submit order below or cancel to reclaim MUSD
                  </p>
                  <button
                    onClick={handleCancelCovenant}
                    className="text-xs text-rose-400 hover:text-rose-300 flex items-center gap-1"
                  >
                    <Unlock size={10} />
                    Cancel Lock
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        
        {/* Covenant Locking Progress for Active Markets (atomic lock+submit) */}
        {requiresCovenant && (isLocking || lockError) && (
          <div className="mb-3">
            {/* Show locking progress */}
            {isLocking && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg">
                <div className="flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin text-emerald-400" />
                  <div>
                    <p className="text-sm text-emerald-300 font-medium">{LOCK_STEP_LABELS[lockStep]}</p>
                    {lockStep === 'signing' && (
                      <p className="text-xs text-emerald-400/80 mt-1">Approve the transaction in your wallet</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Show lock error */}
            {lockError && !isLocking && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-lg">
                <div className="flex items-center gap-2">
                  <AlertCircle size={14} className="text-rose-400 flex-shrink-0" />
                  <p className="text-xs text-rose-300">{lockError}</p>
                </div>
                <button
                  onClick={resetLockState}
                  className="text-xs text-rose-400 underline mt-2"
                >
                  Try again
                </button>
              </div>
            )}
          </div>
        )}

        {/* Insufficient MUSD warning for active market buy orders */}
        {requiresCovenant && mode === 'buy' && limitPrice && shares && musdBalance !== null && !hasSufficientMusd(
          BigInt(Math.floor(parseFloat(shares || '0') * 100000)),
          BigInt(Math.floor(parseFloat(limitPrice || '0') * 100000000))
        ) && (
          <div className="mb-3">
            <p className="text-xs text-rose-400">
              Insufficient MUSD. You have {formatMusd(musdBalance)} MUSD.
            </p>
          </div>
        )}

        {/* Action Button */}
        <div className="mt-auto">
          <Button
            fullWidth
            size="lg"
            variant={!isConnected ? 'primary' : (outcome === OutcomeType.YES ? 'yes' : 'no')}
            disabled={
              isConnected && (
                orderType === 'market'
                  ? (!amount || !canPlaceMarketOrder)
                  : (!limitPrice || !shares ||
                     (requiresPendingCovenant && !pendingLockResult) ||
                     (requiresCovenant && mode === 'buy' && !hasSufficientMusd(
                       BigInt(Math.floor(parseFloat(shares || '0') * 100000)),
                       BigInt(Math.floor(parseFloat(limitPrice || '0') * 100000000))
                     )))
              ) || isLoading || isLocking
            }
            onClick={isConnected
              ? (requiresCovenant ? handlePlaceActiveOrder : handleTrade)
              : connect
            }
          >
            {getButtonContent()}
          </Button>
          <div className="w-full flex justify-center mt-3">
            <button
              onClick={() => setShowFeeModal(true)}
              className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-300 transition-colors cursor-pointer"
            >
              <Info size={12} />
              <span>Fees: 0.5% / 1.5%</span>
            </button>
          </div>
        </div>
      </div>

      {/* Fee Info Modal */}
      {showFeeModal && (
        <div
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={() => setShowFeeModal(false)}
        >
          <div
            className="bg-slate-800 border border-slate-700 rounded-xl max-w-sm w-full p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-white text-lg font-bold mb-4">Trading Fees</h3>

            <div className="space-y-3 mb-5">
              <div className="flex justify-between items-center">
                <p className="text-white font-medium">Maker Fee</p>
                <span className="text-bch-green font-bold">0.5%</span>
              </div>

              <div className="border-t border-slate-700" />

              <div className="flex justify-between items-center">
                <p className="text-white font-medium">Taker Fee</p>
                <span className="text-bch-green font-bold">1.5%</span>
              </div>
            </div>

            <p className="text-slate-400 text-xs mb-4">
              Fees are enforced on-chain via smart contract. Redemption of winning shares is <span className="text-bch-green font-medium">FREE</span>.
            </p>

            <button
              onClick={() => setShowFeeModal(false)}
              className="w-full bg-slate-700 hover:bg-slate-600 text-white font-medium py-2 px-4 rounded-lg transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TradeForm;
