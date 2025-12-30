/**
 * Faucet Routes
 *
 * Endpoints for claiming test MUSD tokens (for local testing).
 */

import { Hono } from 'hono';
import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate } from 'cashscript';
import { MUSD_CATEGORY_TXID, formatMusd } from '../../config/musd.js';
import { coordinator } from '../../../scripts/common.js';
import { toTokenAddress, isTokenAddress } from '../../wallet/electrum.js';

export const faucetRoutes = new Hono();

// Claim amount: 1000 MUSD (6 decimals)
const CLAIM_AMOUNT = 1_000_000_000n;

/**
 * POST /claim - Claim tMUSD from the faucet
 */
faucetRoutes.post('/claim', async (c) => {
  try {
    const body = await c.req.json<{ recipientAddress: string }>();

    if (!body.recipientAddress) {
      return c.json({
        success: false,
        code: 'INVALID_ADDRESS',
        message: 'recipientAddress is required',
      }, 400);
    }

    let recipientAddress = body.recipientAddress;

    // Convert to token address if needed (tokens must go to z-address)
    if (!isTokenAddress(recipientAddress)) {
      try {
        recipientAddress = toTokenAddress(recipientAddress);
        console.log(`[Faucet] Converted to token address: ${body.recipientAddress} → ${recipientAddress}`);
      } catch {
        return c.json({
          success: false,
          code: 'INVALID_ADDRESS',
          message: 'Invalid Bitcoin Cash address',
        }, 400);
      }
    }

    const provider = new ElectrumNetworkProvider('chipnet');

    // Get coordinator's MUSD UTXOs
    const utxos = await provider.getUtxos(coordinator.tokenAddress);
    const musdUtxos = utxos.filter(u => u.token?.category === MUSD_CATEGORY_TXID);
    const bchUtxos = utxos.filter(u => !u.token && u.satoshis > 1000n);

    // Also check regular address for BCH
    const regularUtxos = await provider.getUtxos(coordinator.address);
    const moreBchUtxos = regularUtxos.filter(u => !u.token && u.satoshis > 1000n);
    bchUtxos.push(...moreBchUtxos);

    // Calculate total MUSD available
    let totalMusd = 0n;
    for (const u of musdUtxos) {
      totalMusd += u.token!.amount;
    }

    console.log(`[Faucet] Claim request from ${recipientAddress}`);
    console.log(`[Faucet] Coordinator MUSD balance: ${formatMusd(totalMusd)} MUSD`);

    if (totalMusd < CLAIM_AMOUNT) {
      return c.json({
        success: false,
        code: 'INSUFFICIENT_MUSD',
        message: `Faucet is empty. Available: ${formatMusd(totalMusd)} MUSD`,
      }, 503);
    }

    if (bchUtxos.length === 0) {
      return c.json({
        success: false,
        code: 'INSUFFICIENT_BCH',
        message: 'Coordinator has no BCH for transaction fees',
      }, 503);
    }

    // Find a MUSD UTXO with enough balance
    const musdUtxo = musdUtxos.find(u => u.token!.amount >= CLAIM_AMOUNT);
    if (!musdUtxo) {
      return c.json({
        success: false,
        code: 'INSUFFICIENT_MUSD',
        message: 'No single UTXO has enough MUSD. Coordinator needs to consolidate UTXOs.',
      }, 503);
    }

    // Find a BCH UTXO for fees
    const feeUtxo = bchUtxos[0];

    console.log(`[Faucet] Building transaction...`);

    const sigTemplate = new SignatureTemplate(coordinator.privateKey);

    const tx = new TransactionBuilder({ provider })
      .addInput(musdUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH());

    // Output 1: MUSD to recipient
    tx.addOutput({
      to: recipientAddress,
      amount: 1000n,
      token: {
        category: MUSD_CATEGORY_TXID,
        amount: CLAIM_AMOUNT,
      },
    });

    // Output 2: Change MUSD back to coordinator (if any)
    const changeMusd = musdUtxo.token!.amount - CLAIM_AMOUNT;
    if (changeMusd > 0n) {
      tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 800n,
        token: {
          category: MUSD_CATEGORY_TXID,
          amount: changeMusd,
        },
      });
    }

    // Output 3: BCH change
    const totalBchIn = musdUtxo.satoshis + feeUtxo.satoshis;
    const bchUsed = 1000n + (changeMusd > 0n ? 800n : 0n) + 500n; // outputs + fee
    const bchChange = totalBchIn - bchUsed;
    if (bchChange > 546n) {
      tx.addOutput({
        to: coordinator.address,
        amount: bchChange,
      });
    }

    console.log(`[Faucet] Sending transaction...`);
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;

    console.log(`[Faucet] ✅ Sent ${formatMusd(CLAIM_AMOUNT)} MUSD to ${recipientAddress}`);
    console.log(`[Faucet]    TXID: ${txid}`);

    return c.json({
      success: true,
      txid,
      amount: '1000',
      recipient: recipientAddress,
      message: `Sent 1000 tMUSD`,
    });

  } catch (err: any) {
    console.error('[Faucet] Error:', err);
    return c.json({
      success: false,
      code: 'FAUCET_ERROR',
      message: err.message || 'Failed to send MUSD',
    }, 500);
  }
});

/**
 * GET /balance - Check faucet balance
 */
faucetRoutes.get('/balance', async (c) => {
  try {
    const provider = new ElectrumNetworkProvider('chipnet');

    const utxos = await provider.getUtxos(coordinator.tokenAddress);
    const musdUtxos = utxos.filter(u => u.token?.category === MUSD_CATEGORY_TXID);

    let totalMusd = 0n;
    for (const u of musdUtxos) {
      totalMusd += u.token!.amount;
    }

    const claimsAvailable = totalMusd / CLAIM_AMOUNT;

    return c.json({
      balanceRaw: totalMusd.toString(),
      balanceFormatted: formatMusd(totalMusd),
      claimsAvailable: Number(claimsAvailable),
      claimAmount: '1000',
    });
  } catch (err: any) {
    return c.json({
      error: err.message,
    }, 500);
  }
});
