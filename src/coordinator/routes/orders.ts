/**
 * Coordinator Orders Routes
 *
 * Routes for order management.
 * - POST /orders/cancel - Cancel a covenant order
 */

import { Hono } from 'hono';
import {
  ElectrumNetworkProvider,
  TransactionBuilder,
  SignatureTemplate,
  Contract,
} from 'cashscript';
import {
  encodeCashAddress,
  CashAddressType,
} from '@bitauth/libauth';
import { coordinator, hexToBin } from '../../../scripts/common.js';
import BuyOrderArtifact from '../../../artifacts/BuyOrder.json' with { type: 'json' };
import SellOrderArtifact from '../../../artifacts/SellOrder.json' with { type: 'json' };
import { getFeeWalletPkhBytes } from '../../config/feeWallet.js';
import { TRADING_FEES } from '../../config/fees.js';
import { getMarketWallet } from '../state.js';

export const orderRoutes = new Hono();

/**
 * Cancel a covenant order via coordinator
 *
 * This endpoint allows users to cancel their BuyOrder or SellOrder covenants
 * using the coordinator's signature (coordinatorCancel function).
 *
 * The coordinator signs the cancel transaction, but funds are always
 * returned to the maker (enforced by the contract).
 */
orderRoutes.post('/cancel', async (c) => {
  try {
    const body = await c.req.json();
    const {
      covenantType, // 'buy' or 'sell'
      lockTxid,     // Transaction ID of the locked covenant
      lockVout,     // Output index of the covenant
      covenantParams, // Original covenant parameters
      marketId,     // Optional: market ID for MarketManager wallet lookup
    } = body;

    // Use market-specific wallet if marketId provided, otherwise global coordinator
    const wallet = marketId ? getMarketWallet(marketId) : coordinator;

    console.log('[Coordinator] Cancel order request:');
    console.log(`  Type: ${covenantType}`);
    console.log(`  Covenant: ${lockTxid}:${lockVout}`);

    if (!covenantType || !lockTxid || lockVout === undefined || !covenantParams) {
      return c.json({ error: 'Missing required fields: covenantType, lockTxid, lockVout, covenantParams' }, 400);
    }

    // Validate covenant type
    if (covenantType !== 'buy' && covenantType !== 'sell') {
      return c.json({ error: 'Invalid covenantType: must be "buy" or "sell"' }, 400);
    }

    // Create network provider
    const provider = new ElectrumNetworkProvider('chipnet');

    // Reconstruct the covenant contract
    const makerPkh = hexToBin(covenantParams.makerPkh);
    const tokenCategory = hexToBin(covenantParams.tokenCategory);
    const pricePerToken = BigInt(covenantParams.pricePerToken);
    const musdCategory = hexToBin(covenantParams.musdCategory);
    const coordinatorPkh = wallet.publicKeyHash;

    const feeRecipientPkh = getFeeWalletPkhBytes();
    let contract: Contract;
    if (covenantType === 'buy') {
      const makerTokenPkh = hexToBin(covenantParams.makerTokenPkh || covenantParams.makerPkh);
      contract = new Contract(
        BuyOrderArtifact,
        [
          makerPkh,
          tokenCategory,
          pricePerToken,
          makerTokenPkh,
          musdCategory,
          coordinatorPkh,
          feeRecipientPkh,
          BigInt(TRADING_FEES.makerFeeBps),
          BigInt(TRADING_FEES.takerFeeBps),
        ],
        { provider },
      );
    } else {
      const makerMusdPkh = hexToBin(covenantParams.makerMusdPkh || covenantParams.makerPkh);
      contract = new Contract(
        SellOrderArtifact,
        [
          makerPkh,
          tokenCategory,
          pricePerToken,
          makerMusdPkh,
          musdCategory,
          coordinatorPkh,
          feeRecipientPkh,
          BigInt(TRADING_FEES.makerFeeBps),
          BigInt(TRADING_FEES.takerFeeBps),
        ],
        { provider },
      );
    }

    console.log(`  Reconstructed contract: ${contract.tokenAddress}`);

    // Get the covenant UTXO
    const covenantUtxos = await contract.getUtxos();
    const covenantUtxo = covenantUtxos.find(
      (u) => u.txid === lockTxid && u.vout === lockVout
    );

    if (!covenantUtxo) {
      return c.json({
        error: 'Covenant UTXO not found. It may have been spent or the parameters do not match.',
        expectedAddress: contract.tokenAddress,
      }, 404);
    }

    console.log(`  Found UTXO: ${covenantUtxo.satoshis} sats, ${covenantUtxo.token?.amount} tokens`);

    // Get coordinator's BCH UTXOs for fees
    // IMPORTANT: Use the SMALLEST sufficient UTXO because the contract only allows
    // 1 output (no change). Everything from inputs minus output becomes miner fee!
    const coordUtxos = await provider.getUtxos(wallet.tokenAddress);
    const bchUtxos = coordUtxos
      .filter((u) => !u.token && u.satoshis >= 2000n)
      .sort((a, b) => Number(a.satoshis - b.satoshis)); // Sort ascending by size
    const feeUtxo = bchUtxos[0]; // Use smallest sufficient UTXO

    if (!feeUtxo) {
      return c.json({ error: 'Coordinator has no BCH for transaction fees' }, 500);
    }

    // Build and send the cancel transaction using coordinatorCancel
    const sigTemplate = new SignatureTemplate(wallet.privateKey);

    // Build maker's token address for output
    const makerTokenAddressResult = encodeCashAddress({
      prefix: 'bchtest',
      type: CashAddressType.p2pkhWithTokens,
      payload: makerPkh,
    });

    if (typeof makerTokenAddressResult === 'string') {
      return c.json({ error: `Failed to encode maker address: ${makerTokenAddressResult}` }, 500);
    }

    const makerTokenAddress = makerTokenAddressResult.address;
    console.log(`  Maker token address: ${makerTokenAddress}`);

    // Use TransactionBuilder for proper covenant unlock
    const txBuilder = new TransactionBuilder({ provider });

    // Add the covenant input with coordinatorCancel unlock
    txBuilder.addInput(
      covenantUtxo,
      contract.unlock.coordinatorCancel(wallet.publicKey, sigTemplate)
    );

    // Add fee input (coordinator's BCH)
    txBuilder.addInput(feeUtxo, sigTemplate.unlockP2PKH());

    // Output 0: tokens/MUSD back to maker
    // Contract requires EXACTLY 1 output, so no change output allowed
    // Coordinator pays the fee (covenant satoshis + coordinator fee UTXO - output amount - fee)
    if (covenantUtxo.token) {
      // The output gets at least 800 sats for dust
      const outputAmount = 800n;
      txBuilder.addOutput({
        to: makerTokenAddress,
        amount: outputAmount,
        token: {
          category: covenantUtxo.token.category,
          amount: covenantUtxo.token.amount,
        },
      });

      // Total fee = (covenant sats + fee UTXO sats) - output amount
      // This goes to miners, no change output
      console.log(`  Output: ${outputAmount} sats with ${covenantUtxo.token.amount} tokens`);
      console.log(`  Fee paid by coordinator: ${feeUtxo.satoshis + covenantUtxo.satoshis - outputAmount} sats`);
    }

    // Build and broadcast
    const txHex = await txBuilder.build();
    const txid = await provider.sendRawTransaction(txHex);

    console.log(`[Coordinator] Order cancelled: ${txid}`);

    return c.json({
      success: true,
      txid,
      message: `${covenantType === 'buy' ? 'MUSD' : 'Tokens'} returned to maker`,
    });

  } catch (error: any) {
    console.error('[Coordinator] Cancel order failed:', error);
    return c.json({ error: error.message }, 500);
  }
});
