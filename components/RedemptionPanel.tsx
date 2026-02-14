import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Market } from '../types';
import { useWallet, WcTransactionObject, getElectrumProvider } from '../src/wallet';
import { Trophy, AlertCircle, Loader2, ExternalLink, Wallet, CheckCircle2 } from 'lucide-react';
import Button from './Button';
import {
  recordRedemption as recordRedemptionApi,
  getRedemptions,
  RedemptionRecord,
} from '../src/services/coordinatorApi';

const COORDINATOR_URL = import.meta.env.VITE_COORDINATOR_API || 'http://localhost:3002';

interface RedemptionPanelProps {
  market: Market;
  relatedMarkets?: Market[];
  yesTokenCategory?: string;
  noTokenCategory?: string;
}

interface TokenHoldings {
  yesAmount: bigint;
  noAmount: bigint;
  yesUtxos: Array<{ txid: string; vout: number; amount: bigint }>;
  noUtxos: Array<{ txid: string; vout: number; amount: bigint }>;
}

// Helpers for redemption history persistence (server-first, localStorage fallback)
async function getRedemptionHistoryAsync(
  marketId: string,
  userAddress: string,
): Promise<RedemptionRecord | null> {
  try {
    // Try server first
    const redemptions = await getRedemptions(marketId, userAddress);
    if (redemptions.length > 0) {
      return redemptions[0]; // Return most recent
    }
    return null;
  } catch (error) {
    console.warn('[RedemptionPanel] Server fetch failed, trying localStorage:', error);
    // Fallback to localStorage
    try {
      const key = `redemption_${marketId}_${userAddress}`;
      const stored = localStorage.getItem(key);
      if (stored) {
        const local = JSON.parse(stored);
        // Convert localStorage format to RedemptionRecord format
        return {
          id: '',
          market_id: local.marketId,
          user_address: userAddress,
          token_type: 'yes', // Default, localStorage didn't store this
          amount: local.musdReceived,
          musd_received: local.musdReceived,
          txid: local.txid,
          created_at: local.timestamp,
        };
      }
    } catch {
      // Ignore localStorage errors
    }
    return null;
  }
}

async function saveRedemptionHistoryAsync(
  marketId: string,
  userAddress: string,
  tokenType: 'yes' | 'no',
  amount: string,
  musdReceived: string,
  txid: string,
): Promise<void> {
  try {
    // Save to server
    await recordRedemptionApi({
      marketId,
      userAddress,
      tokenType,
      amount,
      musdReceived,
      txid,
    });
  } catch (error) {
    console.warn('[RedemptionPanel] Server save failed, using localStorage only:', error);
  }

  // Always save to localStorage as backup
  try {
    const key = `redemption_${marketId}_${userAddress}`;
    localStorage.setItem(key, JSON.stringify({
      marketId,
      musdReceived,
      txid,
      timestamp: Date.now(),
    }));
  } catch {
    // Ignore localStorage errors
  }
}

const TOKEN_SCALE = 100000n; // 100,000 raw units = 1 share

function formatTokenAmount(amount: bigint): string {
  const shares = Number(amount) / Number(TOKEN_SCALE);
  return shares.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatMusd(amount: bigint): string {
  const musd = Number(amount) / 1_000_000;
  return musd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const RedemptionPanel: React.FC<RedemptionPanelProps> = ({
  market,
  relatedMarkets,
  yesTokenCategory,
  noTokenCategory,
}) => {
  const { isConnected, connect, isConnecting, tokenAddress, signTransaction } = useWallet();

  // Market selection state for multi-outcome markets
  const [selectedMarketId, setSelectedMarketId] = useState(market.id);

  // Combine all markets in the group
  const allMarkets = useMemo(() => {
    const markets = [market, ...(relatedMarkets || [])];
    // Sort by sortOrder if available
    return markets.sort((a, b) => {
      if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
        return a.sortOrder - b.sortOrder;
      }
      return 0;
    });
  }, [market, relatedMarkets]);

  const isMultiOutcome = allMarkets.length > 1;
  const selectedMarket = allMarkets.find(m => m.id === selectedMarketId) || market;

  // Use selected market's token categories
  const activeYesCategory = selectedMarket.yesCategoryTxid || yesTokenCategory;
  const activeNoCategory = selectedMarket.noCategoryTxid || noTokenCategory;

  // Holdings state
  const [holdings, setHoldings] = useState<TokenHoldings | null>(null);
  const [isLoadingHoldings, setIsLoadingHoldings] = useState(false);
  const [holdingsError, setHoldingsError] = useState<string | null>(null);

  // Redemption state
  const [isRedeeming, setIsRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [redeemSuccess, setRedeemSuccess] = useState<{ txid: string; musdReceived: string } | null>(null);
  const [feeInfo, setFeeInfo] = useState<{
    grossPayout: string;
    feeAmount: string;
    feeRate: number;
    netPayout: string;
  } | null>(null);

  // Past redemption history
  const [pastRedemption, setPastRedemption] = useState<RedemptionRecord | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // Load past redemption history on connect (async, server-first)
  useEffect(() => {
    if (isConnected && tokenAddress && selectedMarket.id) {
      setIsLoadingHistory(true);
      getRedemptionHistoryAsync(selectedMarket.id, tokenAddress)
        .then(record => setPastRedemption(record))
        .finally(() => setIsLoadingHistory(false));
    }
  }, [isConnected, tokenAddress, selectedMarket.id]);

  const outcomeWon = selectedMarket.outcome; // 'yes' or 'no'
  const isYesWinner = outcomeWon === 'yes';

  // Fetch token holdings with retry logic
  const fetchHoldings = useCallback(async () => {
    if (!tokenAddress || !activeYesCategory || !activeNoCategory) return;

    setIsLoadingHoldings(true);
    setHoldingsError(null);

    const MAX_RETRIES = 3;
    const RETRY_DELAYS = [1000, 2000, 4000]; // Exponential backoff: 1s, 2s, 4s

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const provider = getElectrumProvider();
        const utxos = await provider.getUtxos(tokenAddress);

        const yesUtxos: Array<{ txid: string; vout: number; amount: bigint }> = [];
        const noUtxos: Array<{ txid: string; vout: number; amount: bigint }> = [];
        let yesAmount = 0n;
        let noAmount = 0n;

        for (const utxo of utxos) {
          if (utxo.token?.category === activeYesCategory) {
            yesAmount += utxo.token.amount;
            yesUtxos.push({ txid: utxo.txid, vout: utxo.vout, amount: utxo.token.amount });
          } else if (utxo.token?.category === activeNoCategory) {
            noAmount += utxo.token.amount;
            noUtxos.push({ txid: utxo.txid, vout: utxo.vout, amount: utxo.token.amount });
          }
        }

        setHoldings({ yesAmount, noAmount, yesUtxos, noUtxos });
        setIsLoadingHoldings(false);
        return; // Success - exit the retry loop
      } catch (err: any) {
        const isLastAttempt = attempt === MAX_RETRIES - 1;
        console.warn(`[RedemptionPanel] Fetch attempt ${attempt + 1}/${MAX_RETRIES} failed:`, err.message);

        if (isLastAttempt) {
          console.error('[RedemptionPanel] All retry attempts failed:', err);
          setHoldingsError(err.message || 'Failed to fetch token holdings');
          setIsLoadingHoldings(false);
        } else {
          // Wait before retrying
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAYS[attempt]));
        }
      }
    }
  }, [tokenAddress, activeYesCategory, activeNoCategory]);

  // Fetch on mount and when wallet connects
  useEffect(() => {
    if (isConnected && tokenAddress) {
      fetchHoldings();
    }
  }, [isConnected, tokenAddress, fetchHoldings]);

  // Re-fetch holdings when selected market changes (for multi-outcome)
  useEffect(() => {
    if (isConnected && tokenAddress && activeYesCategory && activeNoCategory) {
      // Reset state when switching markets
      setHoldings(null);
      setPastRedemption(null);
      setRedeemSuccess(null);
      setRedeemError(null);
      setFeeInfo(null);
      fetchHoldings();
    }
  }, [selectedMarketId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Calculate winning amounts
  const winningAmount = holdings ? (isYesWinner ? holdings.yesAmount : holdings.noAmount) : 0n;
  const winningUtxos = holdings ? (isYesWinner ? holdings.yesUtxos : holdings.noUtxos) : [];

  // MUSD received = 1 MUSD per share (at $1.00 price)
  // 1 share = 100,000 raw token units (TOKEN_SCALE)
  // 1 MUSD = 1,000,000 raw MUSD units (6 decimals)
  // So: musdUnits = (tokenUnits / TOKEN_SCALE) * 1,000,000 = tokenUnits * 10
  const MUSD_SCALE = 1_000_000n;
  const musdToReceive = (winningAmount * MUSD_SCALE) / TOKEN_SCALE;

  // Redemption step tracking for UI
  const [redeemStep, setRedeemStep] = useState<string>('');

  // Handle redemption - consolidate if needed, then redeem via WalletConnect
  const handleRedeem = async () => {
    if (!winningUtxos.length || !tokenAddress) return;

    setIsRedeeming(true);
    setRedeemError(null);
    setRedeemSuccess(null);
    setFeeInfo(null);
    setRedeemStep('');

    try {
      let redeemTxid: string;
      let redeemVout = 0;
      let redeemAmount = winningAmount;
      const needsConsolidation = winningUtxos.length > 1;

      // Step 1: Consolidate multiple UTXOs into one (if needed)
      if (needsConsolidation) {
        console.log(`[RedemptionPanel] Consolidating ${winningUtxos.length} UTXOs...`);
        setRedeemStep(`Consolidating ${winningUtxos.length} token UTXOs (1/2)...`);

        const consolidateRes = await fetch(
          `${COORDINATOR_URL}/markets/${selectedMarket.id}/prepare-consolidation`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userAddress: tokenAddress,
              tokenUtxos: winningUtxos.map(u => ({
                txid: u.txid, vout: u.vout, amount: u.amount.toString(),
              })),
            }),
          }
        );
        const consolidateData = await consolidateRes.json();

        if (!consolidateRes.ok) {
          throw new Error(consolidateData.error || consolidateData.message || 'Failed to prepare consolidation');
        }

        setRedeemStep('Sign consolidation in wallet (1/2)...');
        const consolidateResult = await signTransaction(
          consolidateData.wcTransactionObject as WcTransactionObject
        );

        if (!consolidateResult) {
          throw new Error('Consolidation transaction was rejected');
        }

        console.log(`[RedemptionPanel] Consolidated: ${consolidateResult.signedTransactionHash}`);
        redeemTxid = consolidateResult.signedTransactionHash;
        redeemAmount = BigInt(consolidateData.consolidatedAmount);

        // Wait for mempool propagation
        setRedeemStep('Waiting for network confirmation...');
        await new Promise(r => setTimeout(r, 3000));
      } else {
        redeemTxid = winningUtxos[0].txid;
        redeemVout = winningUtxos[0].vout;
        redeemAmount = winningUtxos[0].amount;
      }

      // Step 2: Redeem consolidated UTXO (with retry for mempool propagation)
      setRedeemStep(needsConsolidation ? 'Preparing redemption (2/2)...' : 'Preparing redemption...');
      let redeemData: any;

      for (let attempt = 0; attempt < 3; attempt++) {
        const redeemRes = await fetch(
          `${COORDINATOR_URL}/markets/${selectedMarket.id}/prepare-redemption`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userAddress: tokenAddress,
              tokenUtxoTxid: redeemTxid,
              tokenUtxoVout: redeemVout,
              amount: redeemAmount.toString(),
            }),
          }
        );
        redeemData = await redeemRes.json();

        if (redeemRes.ok) break;

        // Retry if UTXO not visible yet (mempool propagation delay)
        if (attempt < 2 && redeemData.error?.includes('not found')) {
          console.log(`[RedemptionPanel] Consolidated UTXO not visible yet, retrying in 3s... (attempt ${attempt + 1}/3)`);
          setRedeemStep('Waiting for token UTXO to appear...');
          await new Promise(r => setTimeout(r, 3000));
        } else {
          throw new Error(redeemData.error || redeemData.message || 'Failed to prepare redemption');
        }
      }

      // Capture fee info if available
      if (redeemData.feeInfo) {
        setFeeInfo(redeemData.feeInfo);
        console.log(`[RedemptionPanel] Fee info:`, redeemData.feeInfo);
      }

      setRedeemStep(needsConsolidation ? 'Sign redemption in wallet (2/2)...' : 'Sign redemption in wallet...');
      const redeemResult = await signTransaction(
        redeemData.wcTransactionObject as WcTransactionObject
      );

      if (!redeemResult) {
        throw new Error('Redemption transaction was rejected');
      }

      console.log(`[RedemptionPanel] Redeemed: ${redeemResult.signedTransactionHash}`);

      const totalMusdReceived = redeemData.musdAmount || '0';
      setRedeemSuccess({
        txid: redeemResult.signedTransactionHash,
        musdReceived: totalMusdReceived.toString(),
      });

      // Save to server (with localStorage backup)
      if (tokenAddress) {
        await saveRedemptionHistoryAsync(
          selectedMarket.id,
          tokenAddress,
          isYesWinner ? 'yes' : 'no',
          winningAmount.toString(),
          totalMusdReceived.toString(),
          redeemResult.signedTransactionHash,
        );
        setPastRedemption({
          id: '',
          market_id: selectedMarket.id,
          user_address: tokenAddress,
          token_type: isYesWinner ? 'yes' : 'no',
          amount: winningAmount.toString(),
          musd_received: totalMusdReceived.toString(),
          txid: redeemResult.signedTransactionHash,
          created_at: Date.now(),
        });
      }

      // Refresh holdings after successful redemption
      setTimeout(fetchHoldings, 3000);
    } catch (err: any) {
      console.error('[RedemptionPanel] Redemption failed:', err);
      setRedeemError(err.message || 'Redemption failed');
      // Still refresh to show partial progress
      setTimeout(fetchHoldings, 2000);
    } finally {
      setIsRedeeming(false);
      setRedeemStep('');
    }
  };

  // Helper to extract outcome label
  const getOutcomeLabel = (m: Market) => {
    return m.outcomeLabel || m.question.match(/Does ["'](.+?)["'] win/i)?.[1] || m.question;
  };

  return (
    <div className="bg-market-card border border-slate-700 rounded-xl flex flex-col overflow-hidden">
      {/* Market Selector for Multi-Outcome */}
      {isMultiOutcome && (
        <div className="border-b border-slate-700 bg-slate-800/50">
          {allMarkets.length <= 3 ? (
            // Full-width tabs for 3 or fewer outcomes (matching TradeForm style)
            <div className="grid" style={{ gridTemplateColumns: `repeat(${allMarkets.length}, minmax(0, 1fr))` }}>
              {allMarkets.map((m, index) => {
                const label = getOutcomeLabel(m);
                const isSelected = m.id === selectedMarketId;
                const isWinner = m.status === 'resolved' && m.outcome === 'yes';
                const isLoser = m.status === 'resolved' && m.outcome === 'no';
                const borderClass = index !== allMarkets.length - 1 ? 'border-r border-slate-700' : '';

                // Winner gets green, loser gets red, otherwise use index-based colors
                let activeColor = '#3B82F6'; // Default blue
                if (isWinner) {
                  activeColor = '#10B981'; // Green for winner
                } else if (isLoser) {
                  activeColor = '#EF4444'; // Red for loser
                } else if (allMarkets.length === 3 && index === 1) {
                  activeColor = '#64748b'; // Gray for middle (Draw)
                } else if (index === 1) {
                  activeColor = '#F59E0B'; // Orange for second option
                }

                return (
                  <button
                    key={m.id}
                    onClick={() => setSelectedMarketId(m.id)}
                    className={`
                      relative flex flex-col items-center justify-center py-4 px-2 transition-all
                      ${borderClass}
                      ${isSelected ? 'bg-slate-700/30' : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'}
                    `}
                  >
                    <span className={`text-sm font-bold mb-1.5 flex items-center gap-1 ${isSelected ? 'text-white' : 'text-slate-300'}`}>
                      {label}
                      {isWinner && <Trophy size={12} className="text-emerald-400" />}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold ${
                      isWinner
                        ? 'bg-market-yes/20 text-market-yes border border-market-yes/30'
                        : 'bg-market-no/20 text-market-no border border-market-no/30'
                    }`}>
                      {isWinner ? 'YES wins' : 'NO wins'}
                    </span>

                    {/* Active Indicator Bar */}
                    {isSelected && (
                      <div
                        className="absolute bottom-0 left-0 right-0 h-0.5"
                        style={{ backgroundColor: activeColor }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            // Dropdown for 4+ outcomes
            <div className="p-4">
              <label className="text-xs text-slate-400 font-semibold uppercase tracking-wider mb-2 block">
                Select Outcome
              </label>
              <select
                value={selectedMarketId}
                onChange={(e) => setSelectedMarketId(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm"
              >
                {allMarkets.map((m) => {
                  const label = getOutcomeLabel(m);
                  const isWinner = m.status === 'resolved' && m.outcome === 'yes';
                  return (
                    <option key={m.id} value={m.id}>
                      {label} {isWinner ? '✓ WINNER' : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Content */}
      <div className="p-5 space-y-5">
        {/* Not Connected State */}
        {!isConnected && (
          <div className="text-center py-6">
            <Wallet className="w-10 h-10 mx-auto mb-3 text-slate-500" />
            <p className="text-slate-400 mb-4">Connect your wallet to see your position</p>
            <Button
              onClick={connect}
              disabled={isConnecting}
              className="bg-bch-green hover:bg-bch-green/90"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Connecting...
                </>
              ) : (
                'Connect Wallet'
              )}
            </Button>
          </div>
        )}

        {/* Loading State */}
        {isConnected && isLoadingHoldings && (
          <div className="text-center py-6">
            <Loader2 className="w-8 h-8 mx-auto mb-3 animate-spin text-slate-500" />
            <p className="text-slate-400">Loading your holdings...</p>
          </div>
        )}

        {/* Error State */}
        {isConnected && holdingsError && (
          <div className="bg-red-900/20 border border-red-800/30 rounded-lg p-4">
            <div className="flex items-center gap-2 text-red-400">
              <AlertCircle className="w-5 h-5" />
              <span>{holdingsError}</span>
            </div>
            <button
              onClick={fetchHoldings}
              className="mt-2 text-sm text-red-400 hover:text-red-300 underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* Holdings Display */}
        {isConnected && holdings && !isLoadingHoldings && (
          <>
            {/* Your Position */}
            <div className="space-y-3">
              <h3 className="text-sm font-medium text-slate-400 uppercase tracking-wider">Your Position</h3>

              {/* YES tokens - always first */}
              {holdings.yesAmount > 0n && (
                <div className={`p-4 rounded-lg ${isYesWinner ? 'bg-emerald-900/20 border border-emerald-800/30' : 'bg-slate-800/50 border border-slate-700'}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <span className={`text-xs font-medium px-2 py-0.5 rounded ${isYesWinner ? 'bg-emerald-500/20 text-emerald-400' : 'bg-slate-600/50 text-slate-400'}`}>
                        {isYesWinner ? 'WINNING' : 'LOSING'}
                      </span>
                      <p className={`mt-2 font-medium ${isYesWinner ? 'text-white' : 'text-slate-400'}`}>
                        {formatTokenAmount(holdings.yesAmount)} YES shares
                      </p>
                    </div>
                    <div className="text-right">
                      {isYesWinner ? (
                        <>
                          <p className="text-slate-400 text-sm">Redeemable for</p>
                          <p className="text-lg font-bold text-emerald-400">
                            ${formatMusd(musdToReceive)} MUSD
                          </p>
                        </>
                      ) : (
                        <p className="text-slate-500 text-sm">No value</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* NO tokens - always second */}
              {holdings.noAmount > 0n && (
                <div className={`p-4 rounded-lg ${!isYesWinner ? 'bg-rose-900/20 border border-rose-800/30' : 'bg-slate-800/50 border border-slate-700'}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <span className={`text-xs font-medium px-2 py-0.5 rounded ${!isYesWinner ? 'bg-rose-500/20 text-rose-400' : 'bg-slate-600/50 text-slate-400'}`}>
                        {!isYesWinner ? 'WINNING' : 'LOSING'}
                      </span>
                      <p className={`mt-2 font-medium ${!isYesWinner ? 'text-white' : 'text-slate-400'}`}>
                        {formatTokenAmount(holdings.noAmount)} NO shares
                      </p>
                    </div>
                    <div className="text-right">
                      {!isYesWinner ? (
                        <>
                          <p className="text-slate-400 text-sm">Redeemable for</p>
                          <p className="text-lg font-bold text-rose-400">
                            ${formatMusd(musdToReceive)} MUSD
                          </p>
                        </>
                      ) : (
                        <p className="text-slate-500 text-sm">No value</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Past redemption - show if no winning tokens but has history */}
              {winningAmount === 0n && pastRedemption && (
                <div className="p-4 rounded-lg bg-emerald-900/20 border border-emerald-800/30">
                  <div className="flex items-center gap-2 text-emerald-400 mb-2">
                    <CheckCircle2 className="w-5 h-5" />
                    <span className="font-medium">Already Claimed</span>
                  </div>
                  <p className="text-slate-300 text-sm">
                    You claimed <strong>${formatMusd(BigInt(pastRedemption.musd_received))}</strong> MUSD
                    <span className="text-slate-500 ml-1">
                      on {new Date(pastRedemption.created_at).toLocaleDateString()}
                    </span>
                  </p>
                  <a
                    href={`https://chipnet.chaingraph.cash/tx/${pastRedemption.txid}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-sm text-emerald-400 hover:text-emerald-300 mt-2"
                  >
                    View transaction
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              {/* Loading history */}
              {winningAmount === 0n && !pastRedemption && isLoadingHistory && (
                <div className="p-4 rounded-lg bg-slate-800/50 border border-slate-700 text-center">
                  <Loader2 className="w-4 h-4 mx-auto animate-spin text-slate-500" />
                </div>
              )}

              {/* No tokens at all */}
              {holdings.yesAmount === 0n && holdings.noAmount === 0n && !pastRedemption && !isLoadingHistory && (
                <div className="p-4 rounded-lg bg-slate-800/50 border border-slate-700 text-center">
                  <p className="text-slate-400">
                    You don't hold any tokens for this market
                  </p>
                </div>
              )}
            </div>

            {/* Redemption Action */}
            {winningAmount > 0n && !redeemSuccess && (
              <div className="pt-2">
                {redeemError && (
                  <div className="mb-4 bg-red-900/20 border border-red-800/30 rounded-lg p-3">
                    <div className="flex items-center gap-2 text-red-400 text-sm">
                      <AlertCircle className="w-4 h-4" />
                      <span>{redeemError}</span>
                    </div>
                  </div>
                )}

                {/* Fee Breakdown - shown when there's a fee */}
                {feeInfo && BigInt(feeInfo.feeAmount) > 0n && (
                  <div className="mb-4 bg-slate-800/50 border border-slate-700 rounded-lg p-4">
                    <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-3">Fee Breakdown</h4>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-slate-400">Gross payout</span>
                        <span className="text-white">${formatMusd(BigInt(feeInfo.grossPayout))}</span>
                      </div>
                      <div className="flex justify-between text-amber-400">
                        <span>Platform fee ({(feeInfo.feeRate * 100).toFixed(0)}%)</span>
                        <span>-${formatMusd(BigInt(feeInfo.feeAmount))}</span>
                      </div>
                      <div className="flex justify-between border-t border-slate-700 pt-2 font-medium">
                        <span className="text-white">You receive</span>
                        <span className="text-white">${formatMusd(BigInt(feeInfo.netPayout))}</span>
                      </div>
                    </div>
                  </div>
                )}

                <Button
                  onClick={handleRedeem}
                  disabled={isRedeeming}
                  className={`w-full py-3 ${isYesWinner ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'}`}
                >
                  {isRedeeming ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      {redeemStep || 'Awaiting wallet signature...'}
                    </>
                  ) : (
                    <>
                      Redeem ${formatMusd(feeInfo ? BigInt(feeInfo.netPayout) : musdToReceive)} MUSD
                      {feeInfo && BigInt(feeInfo.feeAmount) > 0n && (
                        <span className="text-xs opacity-75 ml-1">(after fee)</span>
                      )}
                    </>
                  )}
                </Button>
                <p className="mt-2 text-xs text-slate-500 text-center">
                  {feeInfo && BigInt(feeInfo.feeAmount) > 0n
                    ? `${(feeInfo.feeRate * 100).toFixed(0)}% redemption fee • You will sign in your wallet`
                    : 'You will sign this transaction in your wallet'
                  }
                </p>

                {winningUtxos.length > 1 && (
                  <p className="mt-2 text-xs text-slate-500 text-center">
                    {winningUtxos.length} token UTXOs will be consolidated first (2 signatures total).
                  </p>
                )}
              </div>
            )}

            {/* Success State */}
            {redeemSuccess && (
              <div className="bg-emerald-900/20 border border-emerald-800/30 rounded-lg p-4">
                <div className="flex items-center gap-2 text-emerald-400 mb-2">
                  <CheckCircle2 className="w-5 h-5" />
                  <span className="font-medium">Redemption Successful!</span>
                </div>
                <p className="text-slate-300 text-sm mb-3">
                  You received <strong>${formatMusd(BigInt(redeemSuccess.musdReceived))}</strong> MUSD
                </p>
                <a
                  href={`https://chipnet.chaingraph.cash/tx/${redeemSuccess.txid}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-emerald-400 hover:text-emerald-300"
                >
                  View transaction
                  <ExternalLink className="w-3 h-3" />
                </a>

                {winningAmount > 0n && (
                  <Button
                    onClick={() => {
                      setRedeemSuccess(null);
                      fetchHoldings();
                    }}
                    className="w-full mt-4 bg-slate-700 hover:bg-slate-600"
                  >
                    Redeem More
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default RedemptionPanel;
