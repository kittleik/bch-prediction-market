/**
 * Trading Simulator — TradingAgent
 *
 * Independent trader with its own wallet, balance tracking, and order operations.
 * Uses real chipnet TXs via the intent API + CashScript covenant locking.
 *
 * Key flow for placing a buy order:
 *  1. POST /orders/intent → intentId, feeType, requiredMusd
 *  2. Build BuyOrder contract (9 params) → get covenant tokenAddress
 *  3. Lock MUSD in covenant via TransactionBuilder
 *  4. PUT /orders/intent/:id/confirm → order placed + matching triggered
 */

import {
  ElectrumNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
  type Utxo,
} from 'cashscript';
import { hexToBin, binToHex } from '@bitauth/libauth';
import { generateWallet, type Wallet } from '../../scripts/common.js';
import {
  createBuyOrderContract,
  createSellOrderContract,
} from '../services/covenantService.js';
import { MUSD_CATEGORY, MUSD_CATEGORY_TXID } from '../config/musd.js';
import { SimulatorLogger } from './logger.js';
import type {
  OrderRecord,
  OrderResult,
  CancelResult,
  CancelOrderParams,
  LimitOrderParams,
  MarketOrderParams,
  AgentSummary,
} from './types.js';

// =============================================================================
// Constants
// =============================================================================

/** BCH dust for covenant UTXO (must be spendable) */
const COVENANT_DUST_SATS = 1000n;
/** BCH dust for token change outputs */
const TOKEN_CHANGE_DUST_SATS = 1000n;
/** Conservative TX fee estimate */
const ESTIMATED_FEE_SATS = 500n;
/** Minimum BCH for a change output to be created */
const MIN_CHANGE_SATS = 546n;
/** Time to wait for mempool propagation (ms) */
const MEMPOOL_WAIT_MS = 3000;

// =============================================================================
// TradingAgent
// =============================================================================

export class TradingAgent {
  id: string;
  name: string;
  wallet!: Wallet;
  provider: ElectrumNetworkProvider;
  logger: SimulatorLogger;

  musdBalance = 0n;
  bchBalance = 0n;
  openOrders: OrderRecord[] = [];
  filledOrders: OrderRecord[] = [];
  tokenHoldings = new Map<string, bigint>();

  private coordinatorUrl: string;
  private orderbookUrl: string;

  constructor(opts: {
    id: string;
    name: string;
    provider: ElectrumNetworkProvider;
    logger: SimulatorLogger;
    coordinatorUrl: string;
    orderbookUrl: string;
  }) {
    this.id = opts.id;
    this.name = opts.name;
    this.provider = opts.provider;
    this.logger = opts.logger;
    this.coordinatorUrl = opts.coordinatorUrl;
    this.orderbookUrl = opts.orderbookUrl;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /** Create a fresh random chipnet wallet */
  async initialize(): Promise<void> {
    this.wallet = generateWallet();
    this.logger.info(`Wallet created: ${this.wallet.address}`, {
      agent: this.name,
    });
  }

  /** Claim tMUSD from the coordinator faucet */
  async claimMusd(): Promise<string> {
    const resp = await fetch(`${this.coordinatorUrl}/faucet/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipientAddress: this.wallet.tokenAddress }),
    });

    if (!resp.ok) {
      const err = await resp
        .json()
        .catch(() => ({ message: resp.statusText }));
      throw new Error(`Faucet claim failed: ${err.message}`);
    }

    const data = await resp.json();
    this.logger.success(`Claimed tMUSD from faucet`, {
      agent: this.name,
      txid: data.txid,
    });
    return data.txid;
  }

  /** Refresh all balances from on-chain UTXOs */
  async refreshBalances(): Promise<void> {
    const utxos = await this.getAllUtxos();

    this.bchBalance = 0n;
    this.musdBalance = 0n;
    this.tokenHoldings.clear();

    for (const u of utxos) {
      this.bchBalance += u.satoshis;
      if (u.token) {
        if (u.token.category === MUSD_CATEGORY_TXID) {
          this.musdBalance += u.token.amount;
        } else {
          const cur = this.tokenHoldings.get(u.token.category) ?? 0n;
          this.tokenHoldings.set(u.token.category, cur + u.token.amount);
        }
      }
    }

    this.logger.debug(
      `Balances: ${this.fmtMusd(this.musdBalance)} MUSD, ${this.bchBalance} sats, ${this.tokenHoldings.size} token types`,
      { agent: this.name },
    );
  }

  // ---------------------------------------------------------------------------
  // Trading — Limit BUY
  // ---------------------------------------------------------------------------

  /** Place a limit BUY order (locks MUSD in BuyOrder covenant) */
  async placeLimitBuyOrder(params: LimitOrderParams): Promise<OrderResult> {
    const label = `BUY ${params.tokenType.toUpperCase()} @ $${this.fmtPrice(params.price)}`;
    this.logger.info(`Placing ${label}`, { agent: this.name, step: label });

    try {
      // 1. Create intent → get feeType + requiredMusd
      const intent = await this.createIntent({
        marketId: params.marketId,
        side: 'buy',
        tokenType: params.tokenType,
        amount: params.amount.toString(),
        price: params.price.toString(),
      });

      this.logger.debug(
        `Intent ${intent.intentId}: fee=${intent.feeType}, requiredMusd=${intent.requiredMusd}`,
        { agent: this.name },
      );

      // 2. Build BuyOrder contract (9 params, price in PRICE_SCALE)
      // params.tokenCategory is already LE hex (on-chain format) — hexToBin directly
      const coordinatorPkhBytes = hexToBin(params.coordinatorPkh);
      const tokenCategoryBytes = hexToBin(params.tokenCategory);

      const contract = createBuyOrderContract(
        this.provider,
        this.wallet.publicKeyHash,
        tokenCategoryBytes,
        params.price, // PRICE_SCALE (100,000,000 = $1.00)
        this.wallet.publicKeyHash,
        coordinatorPkhBytes,
      );

      // 3. Lock MUSD in covenant
      const requiredMusd = BigInt(intent.requiredMusd);
      const lockTxid = await this.buildAndBroadcastBuyLock(
        contract,
        requiredMusd,
      );

      this.logger.success(`Covenant locked: ${lockTxid.slice(0, 16)}...`, {
        agent: this.name,
        txid: lockTxid,
      });

      // 4. Wait for mempool propagation
      await this.sleep(MEMPOOL_WAIT_MS);

      // 5. Confirm intent with covenant proof
      const confirm = await this.confirmIntent(intent.intentId, {
        lockTxid,
        lockVout: 0,
        covenantAddress: contract.tokenAddress,
        covenantType: 'buy',
        makerPkh: this.wallet.publicKeyHashHex,
        covenantTokenCategory: binToHex(tokenCategoryBytes),
      });

      // 6. Track order
      const record = this.trackOrder({
        orderId: confirm.orderId || intent.intentId,
        intentId: intent.intentId,
        marketId: params.marketId,
        side: 'buy',
        tokenType: params.tokenType,
        amount: params.amount.toString(),
        price: params.price.toString(),
        feeType: intent.feeType,
        status: (confirm.status as OrderRecord['status']) || 'open',
        lockTxid,
        lockVout: 0,
        covenantAddress: contract.tokenAddress,
        covenantType: 'buy',
      });

      return {
        success: true,
        orderId: record.orderId,
        intentId: intent.intentId,
        status: record.status,
        lockTxid,
        feeType: intent.feeType,
      };
    } catch (err: any) {
      this.logger.error(`${label} failed: ${err.message}`, {
        agent: this.name,
      });
      return { success: false, error: err.message };
    }
  }

  // ---------------------------------------------------------------------------
  // Trading — Limit SELL
  // ---------------------------------------------------------------------------

  /** Place a limit SELL order (locks tokens in SellOrder covenant) */
  async placeLimitSellOrder(params: LimitOrderParams): Promise<OrderResult> {
    const label = `SELL ${params.tokenType.toUpperCase()} @ $${this.fmtPrice(params.price)}`;
    this.logger.info(`Placing ${label}`, { agent: this.name, step: label });

    try {
      const intent = await this.createIntent({
        marketId: params.marketId,
        side: 'sell',
        tokenType: params.tokenType,
        amount: params.amount.toString(),
        price: params.price.toString(),
      });

      // params.tokenCategory is already LE hex (on-chain format) — hexToBin directly
      const coordinatorPkhBytes = hexToBin(params.coordinatorPkh);
      const tokenCategoryBytes = hexToBin(params.tokenCategory);

      const contract = createSellOrderContract(
        this.provider,
        this.wallet.publicKeyHash,
        tokenCategoryBytes,
        params.price,
        this.wallet.publicKeyHash,
        coordinatorPkhBytes,
      );

      const lockTxid = await this.buildAndBroadcastSellLock(
        contract,
        params.amount,
        params.tokenCategory,
      );

      this.logger.success(`Sell covenant locked: ${lockTxid.slice(0, 16)}...`, {
        agent: this.name,
        txid: lockTxid,
      });

      await this.sleep(MEMPOOL_WAIT_MS);

      const confirm = await this.confirmIntent(intent.intentId, {
        lockTxid,
        lockVout: 0,
        covenantAddress: contract.tokenAddress,
        covenantType: 'sell',
        makerPkh: this.wallet.publicKeyHashHex,
        covenantTokenCategory: binToHex(tokenCategoryBytes),
      });

      const record = this.trackOrder({
        orderId: confirm.orderId || intent.intentId,
        intentId: intent.intentId,
        marketId: params.marketId,
        side: 'sell',
        tokenType: params.tokenType,
        amount: params.amount.toString(),
        price: params.price.toString(),
        feeType: intent.feeType,
        status: (confirm.status as OrderRecord['status']) || 'open',
        lockTxid,
        lockVout: 0,
        covenantAddress: contract.tokenAddress,
        covenantType: 'sell',
      });

      return {
        success: true,
        orderId: record.orderId,
        intentId: intent.intentId,
        status: record.status,
        lockTxid,
        feeType: intent.feeType,
      };
    } catch (err: any) {
      this.logger.error(`${label} failed: ${err.message}`, {
        agent: this.name,
      });
      return { success: false, error: err.message };
    }
  }

  // ---------------------------------------------------------------------------
  // Trading — Cancel
  // ---------------------------------------------------------------------------

  /** Cancel an open order via coordinator-assisted cancel */
  async cancelOrder(
    orderId: string,
    params: CancelOrderParams,
  ): Promise<CancelResult> {
    this.logger.info(`Cancelling order ${orderId}`, { agent: this.name });

    try {
      const order = this.openOrders.find((o) => o.orderId === orderId);
      if (!order) {
        return {
          success: false,
          error: `Order not found in open orders: ${orderId}`,
        };
      }

      // Build nested covenantParams matching coordinator's POST /orders/cancel
      const covenantParams: Record<string, string> = {
        makerPkh: this.wallet.publicKeyHashHex,
        tokenCategory: params.tokenCategory,   // LE hex
        pricePerToken: params.pricePerToken,
        musdCategory: params.musdCategory,      // LE hex
      };

      // BuyOrder needs makerTokenPkh, SellOrder needs makerMusdPkh
      if (order.covenantType === 'buy') {
        covenantParams.makerTokenPkh = this.wallet.publicKeyHashHex;
      } else {
        covenantParams.makerMusdPkh = this.wallet.publicKeyHashHex;
      }

      const resp = await fetch(`${this.coordinatorUrl}/orders/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          covenantType: order.covenantType,
          lockTxid: order.lockTxid,
          lockVout: order.lockVout,
          marketId: params.marketId,
          covenantParams,
        }),
      });

      if (!resp.ok) {
        const err = await resp
          .json()
          .catch(() => ({ message: resp.statusText }));
        throw new Error(err.message);
      }

      const data = await resp.json();
      this.openOrders = this.openOrders.filter((o) => o.orderId !== orderId);

      this.logger.success(`Order cancelled: ${orderId}`, {
        agent: this.name,
        txid: data.txid,
      });

      return { success: true, txid: data.txid };
    } catch (err: any) {
      this.logger.error(`Cancel failed: ${err.message}`, {
        agent: this.name,
      });
      return { success: false, error: err.message };
    }
  }

  // ---------------------------------------------------------------------------
  // Trading — Market BUY
  // ---------------------------------------------------------------------------

  /** Place a market BUY order (consumes available sell depth) */
  async placeMarketBuyOrder(params: MarketOrderParams): Promise<OrderResult> {
    const label = `MARKET BUY ${params.tokenType.toUpperCase()} (budget: ${params.musdBudget / 1_000_000n} MUSD)`;
    this.logger.info(`Placing ${label}`, { agent: this.name, step: label });

    try {
      // 1. Create intent with orderType: 'market'
      const intent = await this.createIntent({
        marketId: params.marketId,
        side: 'buy',
        tokenType: params.tokenType,
        amount: '0',   // Market order — API computes from depth
        price: '0',    // Market order — API computes worst fill price
        orderType: 'market',
        musdBudget: params.musdBudget.toString(),
      });

      // 2. Extract effective price/amount (set by depth computation)
      const effectivePrice = BigInt(intent.worstFillPrice || intent.price || '0');
      const effectiveAmount = BigInt(intent.fillableTokens || intent.amount || '0');

      if (effectivePrice === 0n || effectiveAmount === 0n) {
        throw new Error('No liquidity: market order could not compute fill');
      }

      this.logger.debug(
        `Market intent ${intent.intentId}: price=${effectivePrice}, amount=${effectiveAmount}, fee=${intent.feeType}`,
        { agent: this.name },
      );

      // 3. Build BuyOrder contract with effectivePrice
      const coordinatorPkhBytes = hexToBin(params.coordinatorPkh);
      const tokenCategoryBytes = hexToBin(params.tokenCategory);

      const contract = createBuyOrderContract(
        this.provider,
        this.wallet.publicKeyHash,
        tokenCategoryBytes,
        effectivePrice,
        this.wallet.publicKeyHash,
        coordinatorPkhBytes,
      );

      // 4. Lock requiredMusd in covenant (same as limit)
      const requiredMusd = BigInt(intent.requiredMusd);
      const lockTxid = await this.buildAndBroadcastBuyLock(
        contract,
        requiredMusd,
      );

      this.logger.success(`Market covenant locked: ${lockTxid.slice(0, 16)}...`, {
        agent: this.name,
        txid: lockTxid,
      });

      await this.sleep(MEMPOOL_WAIT_MS);

      // 5. Confirm intent (same as limit)
      const confirm = await this.confirmIntent(intent.intentId, {
        lockTxid,
        lockVout: 0,
        covenantAddress: contract.tokenAddress,
        covenantType: 'buy',
        makerPkh: this.wallet.publicKeyHashHex,
        covenantTokenCategory: binToHex(tokenCategoryBytes),
      });

      // 6. Track order
      const record = this.trackOrder({
        orderId: confirm.orderId || intent.intentId,
        intentId: intent.intentId,
        marketId: params.marketId,
        side: 'buy',
        tokenType: params.tokenType,
        amount: effectiveAmount.toString(),
        price: effectivePrice.toString(),
        feeType: intent.feeType,
        status: (confirm.status as OrderRecord['status']) || 'open',
        lockTxid,
        lockVout: 0,
        covenantAddress: contract.tokenAddress,
        covenantType: 'buy',
      });

      return {
        success: true,
        orderId: record.orderId,
        intentId: intent.intentId,
        status: record.status,
        lockTxid,
        feeType: intent.feeType,
      };
    } catch (err: any) {
      this.logger.error(`${label} failed: ${err.message}`, {
        agent: this.name,
      });
      return { success: false, error: err.message };
    }
  }

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------

  /** Get agent summary for status reporting */
  getSummary(): AgentSummary {
    const holdings: Record<string, string> = {};
    for (const [cat, amt] of this.tokenHoldings) {
      holdings[cat] = amt.toString();
    }
    return {
      id: this.id,
      name: this.name,
      address: this.wallet?.address ?? '',
      tokenAddress: this.wallet?.tokenAddress ?? '',
      musdBalance: this.musdBalance.toString(),
      bchBalance: this.bchBalance.toString(),
      orderCount: this.openOrders.length,
      tokenHoldings: holdings,
    };
  }

  // ===========================================================================
  // Private — Intent API
  // ===========================================================================

  private async createIntent(params: {
    marketId: string;
    side: 'buy' | 'sell';
    tokenType: 'yes' | 'no';
    amount: string;
    price: string;
    orderType?: 'market';
    musdBudget?: string;
  }): Promise<{
    intentId: string;
    feeType: 'maker' | 'taker';
    requiredMusd: string;
    expiresAt: string;
    amount?: string;
    price?: string;
    fillableTokens?: string;
    worstFillPrice?: string;
  }> {
    const resp = await fetch(`${this.orderbookUrl}/orders/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        maker: this.wallet.tokenAddress,
        makerPk: this.wallet.publicKeyHex,
      }),
    });

    if (!resp.ok) {
      const err = await resp
        .json()
        .catch(() => ({ message: resp.statusText }));
      throw new Error(
        `Intent creation failed: ${err.message || err.code}`,
      );
    }

    return resp.json();
  }

  private async confirmIntent(
    intentId: string,
    covenantProof: {
      lockTxid: string;
      lockVout: number;
      covenantAddress: string;
      covenantType: 'buy' | 'sell';
      makerPkh: string;
      covenantTokenCategory: string;
    },
  ): Promise<{ orderId?: string; status?: string }> {
    const nonce = Date.now().toString();
    const expiry = Math.floor(Date.now() / 1000) + 3600;

    const resp = await fetch(
      `${this.orderbookUrl}/orders/intent/${intentId}/confirm`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...covenantProof,
          signature: this.wallet.publicKeyHex, // Auth proof
          nonce,
          expiry,
        }),
      },
    );

    if (!resp.ok) {
      const err = await resp
        .json()
        .catch(() => ({ message: resp.statusText }));
      throw new Error(
        `Intent confirm failed: ${err.message || err.code}`,
      );
    }

    return resp.json();
  }

  /** Query current order status from orderbook API */
  async getOrderStatus(orderId: string, marketId: string): Promise<string> {
    try {
      const resp = await fetch(
        `${this.orderbookUrl}/orders/${orderId}?marketId=${marketId}`,
      );
      if (!resp.ok) return 'unknown';
      const data = await resp.json();
      return data.status || data.order?.status || 'unknown';
    } catch {
      return 'unknown';
    }
  }

  // ===========================================================================
  // Private — Transaction Building
  // ===========================================================================

  /**
   * Build and broadcast a BUY lock TX.
   * Sends MUSD from agent's wallet to the BuyOrder covenant's tokenAddress.
   *
   * TX structure:
   *  Inputs:  MUSD UTXO(s) + BCH UTXO(s)
   *  Output 0: covenant tokenAddress — dust BCH + requiredMusd MUSD
   *  Output 1: agent tokenAddress — dust BCH + MUSD change (if any)
   *  Output 2: agent address — BCH change (if any)
   */
  private async buildAndBroadcastBuyLock(
    contract: { tokenAddress: string },
    requiredMusd: bigint,
  ): Promise<string> {
    const allUtxos = await this.getAllUtxos();
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);

    // Gather MUSD UTXOs
    const musdUtxos = allUtxos
      .filter((u) => u.token?.category === MUSD_CATEGORY_TXID)
      .sort(
        (a, b) => Number((b.token?.amount ?? 0n) - (a.token?.amount ?? 0n)),
      );

    if (musdUtxos.length === 0) {
      throw new Error(`No MUSD UTXOs found for ${this.name}`);
    }

    let totalMusd = 0n;
    let totalBchFromMusd = 0n;
    const selectedMusd: Utxo[] = [];
    for (const u of musdUtxos) {
      selectedMusd.push(u);
      totalMusd += u.token!.amount;
      totalBchFromMusd += u.satoshis;
      if (totalMusd >= requiredMusd) break;
    }

    if (totalMusd < requiredMusd) {
      throw new Error(
        `Insufficient MUSD: need ${requiredMusd}, have ${totalMusd}`,
      );
    }

    // Gather BCH-only UTXOs for fee coverage
    const bchUtxos = allUtxos
      .filter((u) => !u.token)
      .sort((a, b) => Number(b.satoshis - a.satoshis));

    let totalBchFromBch = 0n;
    const selectedBch: Utxo[] = [];
    for (const u of bchUtxos) {
      selectedBch.push(u);
      totalBchFromBch += u.satoshis;
      if (totalBchFromBch >= COVENANT_DUST_SATS + ESTIMATED_FEE_SATS) break;
    }

    const totalBch = totalBchFromMusd + totalBchFromBch;

    // Build TX
    const tx = new TransactionBuilder({ provider: this.provider });

    for (const u of selectedMusd) {
      tx.addInput(u, sigTemplate.unlockP2PKH());
    }
    for (const u of selectedBch) {
      tx.addInput(u, sigTemplate.unlockP2PKH());
    }

    // Output 0: MUSD → covenant
    tx.addOutput({
      to: contract.tokenAddress,
      amount: COVENANT_DUST_SATS,
      token: { category: MUSD_CATEGORY_TXID, amount: requiredMusd },
    });

    // Output 1: MUSD change → agent (if any)
    const musdChange = totalMusd - requiredMusd;
    let bchUsed = COVENANT_DUST_SATS;
    if (musdChange > 0n) {
      tx.addOutput({
        to: this.wallet.tokenAddress,
        amount: TOKEN_CHANGE_DUST_SATS,
        token: { category: MUSD_CATEGORY_TXID, amount: musdChange },
      });
      bchUsed += TOKEN_CHANGE_DUST_SATS;
    }

    // Output 2: BCH change → agent (if any)
    const bchChange = totalBch - bchUsed - ESTIMATED_FEE_SATS;
    if (bchChange > MIN_CHANGE_SATS) {
      tx.addOutput({
        to: this.wallet.address,
        amount: bchChange,
      });
    }

    const result = await tx.send();
    return result.txid;
  }

  /**
   * Build and broadcast a SELL lock TX.
   * Sends prediction tokens from agent's wallet to the SellOrder covenant.
   *
   * TX structure:
   *  Inputs:  token UTXO(s) + BCH UTXO(s)
   *  Output 0: covenant tokenAddress — dust BCH + tokens
   *  Output 1: agent tokenAddress — dust BCH + token change (if any)
   *  Output 2: agent address — BCH change (if any)
   */
  private async buildAndBroadcastSellLock(
    contract: { tokenAddress: string },
    tokenAmount: bigint,
    tokenCategory: string, // LE hex (on-chain byte order)
  ): Promise<string> {
    const allUtxos = await this.getAllUtxos();
    const sigTemplate = new SignatureTemplate(this.wallet.privateKey);

    // CashScript provider returns categories in BE/display order
    // tokenCategory is LE hex → reverse to BE for UTXO matching
    const categoryBE = binToHex(hexToBin(tokenCategory).reverse());

    // Gather token UTXOs matching the category
    const tokenUtxos = allUtxos
      .filter((u) => u.token?.category === categoryBE)
      .sort(
        (a, b) => Number((b.token?.amount ?? 0n) - (a.token?.amount ?? 0n)),
      );

    if (tokenUtxos.length === 0) {
      throw new Error(
        `No ${tokenCategory.slice(0, 8)}... token UTXOs found for ${this.name}`,
      );
    }

    let totalTokens = 0n;
    let totalBchFromTokens = 0n;
    const selectedTokens: Utxo[] = [];
    for (const u of tokenUtxos) {
      selectedTokens.push(u);
      totalTokens += u.token!.amount;
      totalBchFromTokens += u.satoshis;
      if (totalTokens >= tokenAmount) break;
    }

    if (totalTokens < tokenAmount) {
      throw new Error(
        `Insufficient tokens: need ${tokenAmount}, have ${totalTokens}`,
      );
    }

    // BCH for fees
    const bchUtxos = allUtxos
      .filter((u) => !u.token)
      .sort((a, b) => Number(b.satoshis - a.satoshis));

    let totalBchFromBch = 0n;
    const selectedBch: Utxo[] = [];
    for (const u of bchUtxos) {
      selectedBch.push(u);
      totalBchFromBch += u.satoshis;
      if (totalBchFromBch >= COVENANT_DUST_SATS + ESTIMATED_FEE_SATS) break;
    }

    const totalBch = totalBchFromTokens + totalBchFromBch;

    // Build TX
    const tx = new TransactionBuilder({ provider: this.provider });

    for (const u of selectedTokens) {
      tx.addInput(u, sigTemplate.unlockP2PKH());
    }
    for (const u of selectedBch) {
      tx.addInput(u, sigTemplate.unlockP2PKH());
    }

    // Output 0: tokens → covenant (use BE format for TransactionBuilder)
    tx.addOutput({
      to: contract.tokenAddress,
      amount: COVENANT_DUST_SATS,
      token: { category: categoryBE, amount: tokenAmount },
    });

    // Output 1: token change → agent (if any)
    const tokenChange = totalTokens - tokenAmount;
    let bchUsed = COVENANT_DUST_SATS;
    if (tokenChange > 0n) {
      tx.addOutput({
        to: this.wallet.tokenAddress,
        amount: TOKEN_CHANGE_DUST_SATS,
        token: { category: categoryBE, amount: tokenChange },
      });
      bchUsed += TOKEN_CHANGE_DUST_SATS;
    }

    // Output 2: BCH change → agent (if any)
    const bchChange = totalBch - bchUsed - ESTIMATED_FEE_SATS;
    if (bchChange > MIN_CHANGE_SATS) {
      tx.addOutput({
        to: this.wallet.address,
        amount: bchChange,
      });
    }

    const result = await tx.send();
    return result.txid;
  }

  // ===========================================================================
  // Private — Helpers
  // ===========================================================================

  /** Get all UTXOs across both address types, deduplicated */
  private async getAllUtxos(): Promise<Utxo[]> {
    const [tokenUtxos, regularUtxos] = await Promise.all([
      this.provider.getUtxos(this.wallet.tokenAddress),
      this.provider.getUtxos(this.wallet.address),
    ]);

    const seen = new Set<string>();
    const result: Utxo[] = [];
    for (const u of [...tokenUtxos, ...regularUtxos]) {
      const key = `${u.txid}:${u.vout}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(u);
      }
    }
    return result;
  }

  /** Track an order in the agent's order lists */
  private trackOrder(record: OrderRecord): OrderRecord {
    if (record.status === 'filled') {
      this.filledOrders.push(record);
    } else {
      this.openOrders.push(record);
    }
    return record;
  }

  /** Format MUSD for display (6 decimals) */
  private fmtMusd(raw: bigint): string {
    const whole = raw / 1_000_000n;
    const frac = raw % 1_000_000n;
    if (frac === 0n) return whole.toString();
    return `${whole}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`;
  }

  /** Format price for display (PRICE_SCALE = 100,000,000 = $1.00) */
  private fmtPrice(price: bigint): string {
    return (Number(price) / 100_000_000).toFixed(2);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
