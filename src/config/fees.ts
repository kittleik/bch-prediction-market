/**
 * Fee Configuration - Trading Fees Only
 *
 * Fee model:
 * - Maker fee: 0.5% (50 bps) - collected on each trade
 * - Taker fee: 1.5% (150 bps) - collected on each trade
 * - Redemption: FREE - winners receive full $1.00 per share
 *
 * Trading fees are enforced on-chain via covenant output validation.
 * Fees go to global fee wallet (MUSD).
 */

// =============================================================================
// Trading Fee Configuration
// =============================================================================

/**
 * Trading fees collected on each trade.
 *
 * - Maker fee: 0.5% (50 bps) - paid by order creator, locked in covenant
 * - Taker fee: 1.5% (150 bps) - paid by order filler, deducted from proceeds
 *
 * Fees are enforced on-chain via additional output in fill transactions.
 */
export const TRADING_FEES = {
  /** Maker fee: 0.5% = 50 basis points */
  makerFeeBps: 50,

  /** Taker fee: 1.5% = 150 basis points */
  takerFeeBps: 150,

  /** Maker fee as decimal for display */
  makerFeeRate: 0.005,

  /** Taker fee as decimal for display */
  takerFeeRate: 0.015,
} as const;

/**
 * Calculate trading fee for a given MUSD amount
 *
 * @param musdAmount - Trade value in raw MUSD units
 * @param feeBps - Fee rate in basis points (50 = 0.5%, 150 = 1.5%)
 * @returns Fee amount in raw MUSD units
 */
export function calculateTradingFee(musdAmount: bigint, feeBps: number): bigint {
  return (musdAmount * BigInt(feeBps)) / 10000n;
}

/**
 * Calculate maker fee for a trade
 *
 * @param tradeMusd - Trade value in raw MUSD units
 * @returns Maker fee amount in raw MUSD units (0.5% of trade value)
 *
 * @example
 * // Trade value: $55.00 = 55,000,000 raw MUSD
 * calculateMakerFee(55_000_000n)
 * // Returns: 275_000n ($0.275 = 0.5% of $55)
 */
export function calculateMakerFee(tradeMusd: bigint): bigint {
  return calculateTradingFee(tradeMusd, TRADING_FEES.makerFeeBps);
}

/**
 * Calculate taker fee for a trade
 *
 * @param tradeMusd - Trade value in raw MUSD units
 * @returns Taker fee amount in raw MUSD units (1.5% of trade value)
 *
 * @example
 * // Trade value: $55.00 = 55,000,000 raw MUSD
 * calculateTakerFee(55_000_000n)
 * // Returns: 825_000n ($0.825 = 1.5% of $55)
 */
export function calculateTakerFee(tradeMusd: bigint): bigint {
  return calculateTradingFee(tradeMusd, TRADING_FEES.takerFeeBps);
}

/**
 * Calculate total fees for a trade (maker + taker)
 *
 * @param tradeMusd - Trade value in raw MUSD units
 * @returns Object with maker fee, taker fee, and total
 */
export function calculateTotalTradingFees(tradeMusd: bigint): {
  makerFee: bigint;
  takerFee: bigint;
  totalFees: bigint;
} {
  const makerFee = calculateMakerFee(tradeMusd);
  const takerFee = calculateTakerFee(tradeMusd);
  return {
    makerFee,
    takerFee,
    totalFees: makerFee + takerFee,
  };
}

/**
 * Calculate fee and net amount for maker or taker
 *
 * @param musdAmount - Trade value in raw MUSD units
 * @param isMaker - Whether this is the maker (true) or taker (false)
 * @returns Object with fee amount and net amount after fee
 */
export function calculateNetAmount(
  musdAmount: bigint,
  isMaker: boolean,
): { fee: bigint; net: bigint } {
  const fee = isMaker
    ? calculateMakerFee(musdAmount)
    : calculateTakerFee(musdAmount);
  return { fee, net: musdAmount - fee };
}

/**
 * Get fee rate as display string
 *
 * @param isMaker - Whether this is the maker (true) or taker (false)
 * @returns Fee rate as percentage string (e.g., "0.5%" or "1.5%")
 */
export function getFeeRateDisplay(isMaker: boolean): string {
  const rate = isMaker ? TRADING_FEES.makerFeeRate : TRADING_FEES.takerFeeRate;
  return `${rate * 100}%`;
}

/**
 * Type for maker/taker classification
 */
export type MakerOrTaker = 'maker' | 'taker';

/**
 * Determine maker/taker status based on timestamps (FIFO)
 *
 * The order that was placed first is the maker (provides liquidity).
 * The order that was placed later is the taker (removes liquidity).
 *
 * @param orderTimestamp - Timestamp when order was created
 * @param counterpartyTimestamp - Timestamp when counterparty order was created
 * @returns 'maker' if order was first, 'taker' if order was second
 */
export function determineMakerOrTaker(
  orderTimestamp: number,
  counterpartyTimestamp: number,
): MakerOrTaker {
  return orderTimestamp <= counterpartyTimestamp ? 'maker' : 'taker';
}

// =============================================================================
// Redemption Fee Configuration (DISABLED - redemptions are free)
// =============================================================================

/**
 * Redemption fee configuration
 *
 * DISABLED: Redemptions are now free. Winners receive full $1.00 per share.
 * Fees are collected during trading instead (maker/taker fees).
 *
 * @deprecated Redemption fees are disabled. Use trading fees instead.
 */
export const REDEMPTION_FEE = {
  /** Fee rate: 0% = 0.00 (disabled) */
  rate: 0,

  /** Fee rate in basis points: 0 bps = 0% (disabled) */
  rateBps: 0,
} as const;

/**
 * Calculate redemption fee (disabled - returns 0 fee)
 *
 * @param tokensRedeemed - Raw token units being redeemed
 * @returns Fee breakdown with 0 fee (full payout)
 *
 * @deprecated Redemption fees are disabled. This returns 0 fee.
 */
export function calculateRedemptionFee(tokensRedeemed: bigint): {
  grossPayout: bigint;
  feeAmount: bigint;
  netPayout: bigint;
} {
  // Gross payout: 1 raw token unit = 10 raw MUSD units
  const grossPayout = tokensRedeemed * 10n;

  // No redemption fee - full payout
  return {
    grossPayout,
    feeAmount: 0n,
    netPayout: grossPayout,
  };
}

/**
 * Get the redemption fee rate as a display string
 *
 * @returns "0%" (redemption is free)
 * @deprecated Redemption fees are disabled.
 */
export function getRedemptionFeeRateDisplay(): string {
  return '0%';
}

// =============================================================================
// Legacy Exports (for backward compatibility)
// =============================================================================

/** @deprecated Use TRADING_FEES instead */
export const PROFIT_FEE = REDEMPTION_FEE;

/** @deprecated Redemption fees are disabled */
export function calculateProfitFee(
  tokensRedeemed: bigint,
  _costBasis: bigint,
): {
  grossPayout: bigint;
  netProfit: bigint;
  feeAmount: bigint;
  netPayout: bigint;
} {
  const { grossPayout, feeAmount, netPayout } = calculateRedemptionFee(tokensRedeemed);
  return { grossPayout, netProfit: grossPayout, feeAmount, netPayout };
}
