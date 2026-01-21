/**
 * Token Transfer Script: Move Token Holdings to Per-Market Wallets
 *
 * This script transfers token holdings from the global coordinator wallet
 * to the new per-market wallets created during migration.
 *
 * For each migrated market:
 * 1. Derives the per-market wallet from the stored derivation info
 * 2. Finds YES/NO token UTXOs held by global coordinator
 * 3. Transfers tokens to the per-market wallet
 * 4. Optionally funds new wallets with BCH for future fees
 *
 * Requirements:
 * - COORDINATOR_MASTER_SEED environment variable must be set
 * - MongoDB must be running and accessible
 * - Global coordinator must have sufficient BCH for transfer fees
 *
 * Usage:
 *   COORDINATOR_MASTER_SEED=<hex> npx tsx scripts/transfer-tokens-to-managers.ts [--dry-run] [--fund-bch]
 *
 * Options:
 *   --dry-run     Show what would be done without making changes
 *   --fund-bch    Also send BCH (1000 sats) to each new wallet for future fees
 *   --market-id   Only transfer for a specific market ID
 */

import { ElectrumNetworkProvider, TransactionBuilder, SignatureTemplate, type Utxo } from 'cashscript';
import {
  getMarketsWithDerivation,
  closeDb,
  type Market,
} from '../src/db/index.js';
import { deriveWallet, isMasterSeedConfigured } from '../src/coordinator/walletDerivation.js';
import { coordinator } from './common.js';
import type { Wallet } from './common.js';

const DRY_RUN = process.argv.includes('--dry-run');
const FUND_BCH = process.argv.includes('--fund-bch');
const MARKET_ID_ARG = process.argv.find(arg => arg.startsWith('--market-id='));
const SPECIFIC_MARKET_ID = MARKET_ID_ARG?.split('=')[1];

// BCH amount to fund each new wallet
const BCH_FUNDING_AMOUNT = BigInt(1000);

// Minimum token dust amount
const TOKEN_DUST = BigInt(1000);

interface TransferStats {
  marketsProcessed: number;
  tokensTransferred: number;
  bchFunded: number;
  errors: number;
  skipped: number;
}

async function transferTokensToManagers(): Promise<void> {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║     Token Transfer to Per-Market Wallets                    ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log();

  if (DRY_RUN) {
    console.log('🔍 DRY RUN MODE - No transactions will be sent\n');
  }

  if (FUND_BCH) {
    console.log(`💰 BCH Funding enabled - Will send ${BCH_FUNDING_AMOUNT} sats to each wallet\n`);
  }

  // Check master seed configuration
  if (!isMasterSeedConfigured()) {
    console.error('❌ COORDINATOR_MASTER_SEED environment variable not set or invalid');
    console.error('   Generate one with: openssl rand -hex 32');
    process.exit(1);
  }
  console.log('✓ Master seed configured');

  const stats: TransferStats = {
    marketsProcessed: 0,
    tokensTransferred: 0,
    bchFunded: 0,
    errors: 0,
    skipped: 0,
  };

  const provider = new ElectrumNetworkProvider('chipnet');

  try {
    // Get global coordinator's UTXOs
    console.log('\n📊 Global Coordinator State:');
    console.log(`   Address: ${coordinator.address}`);
    console.log(`   Token Address: ${coordinator.tokenAddress}`);

    const coordinatorUtxos = await provider.getUtxos(coordinator.tokenAddress);
    const coordinatorBchUtxos = await provider.getUtxos(coordinator.address);

    // Find token UTXOs (with tokens) and BCH UTXOs (for fees)
    const tokenUtxos: Utxo[] = coordinatorUtxos.filter(u => u.token);
    const bchUtxos: Utxo[] = [
      ...coordinatorUtxos.filter(u => !u.token && u.satoshis > BigInt(800)),
      ...coordinatorBchUtxos.filter(u => !u.token && u.satoshis > BigInt(800)),
    ];

    console.log(`   Token UTXOs: ${tokenUtxos.length}`);
    console.log(`   BCH UTXOs: ${bchUtxos.length}`);

    // Build category -> UTXOs map
    const categoryToUtxos = new Map<string, Utxo[]>();
    for (const utxo of tokenUtxos) {
      const category = utxo.token!.category;
      const existing = categoryToUtxos.get(category) || [];
      existing.push(utxo);
      categoryToUtxos.set(category, existing);
    }

    console.log(`   Unique token categories: ${categoryToUtxos.size}`);

    // Load migrated markets
    let markets = await getMarketsWithDerivation();

    if (SPECIFIC_MARKET_ID) {
      markets = markets.filter(m => m.id === SPECIFIC_MARKET_ID);
      if (markets.length === 0) {
        console.error(`\n❌ Market ${SPECIFIC_MARKET_ID} not found or not migrated`);
        process.exit(1);
      }
    }

    console.log(`\n📋 Markets to Process: ${markets.length}`);

    // Process each market
    for (const market of markets) {
      stats.marketsProcessed++;

      console.log(`\n─── Market: ${market.id} ───`);
      console.log(`    Question: ${market.question.substring(0, 50)}...`);
      console.log(`    Type: ${market.wallet_derivation_type}`);
      console.log(`    Index: ${market.wallet_derivation_index}`);

      // Skip markets without token categories (not yet activated)
      if (!market.yes_category || !market.no_category) {
        console.log('    ⏭  Skipped - No token categories (market not activated)');
        stats.skipped++;
        continue;
      }

      // Derive the per-market wallet
      const marketWallet = deriveWallet(
        market.wallet_derivation_type!,
        market.wallet_derivation_index!
      );

      // Verify PKH matches
      if (market.public_key_hash && market.public_key_hash !== marketWallet.publicKeyHashHex) {
        console.error(`    ❌ PKH mismatch! Stored: ${market.public_key_hash}, Derived: ${marketWallet.publicKeyHashHex}`);
        stats.errors++;
        continue;
      }

      console.log(`    Wallet: ${marketWallet.tokenAddress}`);

      // Find tokens for this market
      // Note: yes_category/no_category in DB are in txid format (big-endian)
      const yesTokenUtxos = categoryToUtxos.get(market.yes_category) || [];
      const noTokenUtxos = categoryToUtxos.get(market.no_category) || [];

      const yesTotal = yesTokenUtxos.reduce((sum, u) => sum + u.token!.amount, BigInt(0));
      const noTotal = noTokenUtxos.reduce((sum, u) => sum + u.token!.amount, BigInt(0));

      console.log(`    YES tokens: ${yesTotal} (${yesTokenUtxos.length} UTXOs)`);
      console.log(`    NO tokens: ${noTotal} (${noTokenUtxos.length} UTXOs)`);

      if (yesTotal === BigInt(0) && noTotal === BigInt(0)) {
        console.log('    ⏭  Skipped - No tokens to transfer');
        stats.skipped++;
        continue;
      }

      // Check if market wallet already has tokens (already transferred)
      const marketWalletUtxos = await provider.getUtxos(marketWallet.tokenAddress);
      const existingYes = marketWalletUtxos.filter(u => u.token?.category === market.yes_category);
      const existingNo = marketWalletUtxos.filter(u => u.token?.category === market.no_category);

      if (existingYes.length > 0 || existingNo.length > 0) {
        console.log('    ⏭  Skipped - Market wallet already has tokens');
        stats.skipped++;
        continue;
      }

      // Find a BCH UTXO for fees
      const feeUtxo = bchUtxos.shift(); // Take one and remove from pool
      if (!feeUtxo) {
        console.error('    ❌ No BCH UTXOs available for fees!');
        stats.errors++;
        continue;
      }

      // Build and send transfer transaction
      if (!DRY_RUN) {
        try {
          const result = await transferMarketTokens(
            provider,
            coordinator,
            marketWallet,
            market.yes_category,
            market.no_category,
            yesTokenUtxos,
            noTokenUtxos,
            feeUtxo,
            FUND_BCH ? BCH_FUNDING_AMOUNT : BigInt(0)
          );

          console.log(`    ✓ Transferred! TXID: ${result.txid}`);
          stats.tokensTransferred += (yesTotal > BigInt(0) ? 1 : 0) + (noTotal > BigInt(0) ? 1 : 0);
          if (FUND_BCH) {
            stats.bchFunded++;
          }

          // Remove transferred UTXOs from our tracking
          for (const utxo of yesTokenUtxos) {
            const idx = tokenUtxos.indexOf(utxo);
            if (idx >= 0) tokenUtxos.splice(idx, 1);
          }
          for (const utxo of noTokenUtxos) {
            const idx = tokenUtxos.indexOf(utxo);
            if (idx >= 0) tokenUtxos.splice(idx, 1);
          }

        } catch (err) {
          console.error(`    ❌ Transfer failed: ${err}`);
          stats.errors++;
          // Return fee UTXO to pool on error
          bchUtxos.unshift(feeUtxo);
        }
      } else {
        console.log('    [DRY RUN] Would transfer tokens');
        stats.tokensTransferred += (yesTotal > BigInt(0) ? 1 : 0) + (noTotal > BigInt(0) ? 1 : 0);
        if (FUND_BCH) {
          stats.bchFunded++;
        }
      }
    }

    // Summary
    console.log('\n╔════════════════════════════════════════════════════════════╗');
    console.log('║                    Transfer Summary                         ║');
    console.log('╚════════════════════════════════════════════════════════════╝');
    console.log(`  Markets processed: ${stats.marketsProcessed}`);
    console.log(`  Tokens transferred: ${stats.tokensTransferred}`);
    console.log(`  BCH funded: ${stats.bchFunded}`);
    console.log(`  Skipped: ${stats.skipped}`);
    console.log(`  Errors: ${stats.errors}`);

    if (DRY_RUN) {
      console.log('\n  🔍 DRY RUN - No transactions were sent');
      console.log('     Run without --dry-run to execute transfers');
    } else {
      console.log('\n  ✓ Token transfer complete!');
    }

  } catch (err) {
    console.error('\n❌ Transfer failed:', err);
    process.exit(1);
  } finally {
    await closeDb();
  }
}

/**
 * Transfer market tokens from global coordinator to per-market wallet
 */
async function transferMarketTokens(
  provider: ElectrumNetworkProvider,
  fromWallet: Wallet,
  toWallet: Wallet,
  yesCategory: string,
  noCategory: string,
  yesUtxos: Utxo[],
  noUtxos: Utxo[],
  feeUtxo: Utxo,
  bchFundingAmount: bigint
): Promise<{ txid: string }> {
  const sigTemplate = new SignatureTemplate(fromWallet.privateKey);

  const tx = new TransactionBuilder({ provider });

  // Add fee UTXO first
  tx.addInput(feeUtxo, sigTemplate.unlockP2PKH());

  // Add YES token UTXOs
  for (const utxo of yesUtxos) {
    tx.addInput(utxo, sigTemplate.unlockP2PKH());
  }

  // Add NO token UTXOs
  for (const utxo of noUtxos) {
    tx.addInput(utxo, sigTemplate.unlockP2PKH());
  }

  // Calculate totals
  const totalYes = yesUtxos.reduce((sum, u) => sum + u.token!.amount, BigInt(0));
  const totalNo = noUtxos.reduce((sum, u) => sum + u.token!.amount, BigInt(0));
  const totalBchIn = feeUtxo.satoshis +
    yesUtxos.reduce((sum, u) => sum + u.satoshis, BigInt(0)) +
    noUtxos.reduce((sum, u) => sum + u.satoshis, BigInt(0));

  let outputCount = 0;

  // Output: YES tokens to market wallet
  if (totalYes > BigInt(0)) {
    tx.addOutput({
      to: toWallet.tokenAddress,
      amount: TOKEN_DUST,
      token: {
        category: yesCategory,
        amount: totalYes,
      },
    });
    outputCount++;
  }

  // Output: NO tokens to market wallet
  if (totalNo > BigInt(0)) {
    tx.addOutput({
      to: toWallet.tokenAddress,
      amount: TOKEN_DUST,
      token: {
        category: noCategory,
        amount: totalNo,
      },
    });
    outputCount++;
  }

  // Output: BCH funding to market wallet (optional)
  if (bchFundingAmount > BigInt(0)) {
    tx.addOutput({
      to: toWallet.address,
      amount: bchFundingAmount,
    });
    outputCount++;
  }

  // Calculate BCH change
  const bchUsed = BigInt(outputCount) * TOKEN_DUST + bchFundingAmount + BigInt(500); // outputs + fee estimate
  const bchChange = totalBchIn - bchUsed;

  // Output: BCH change back to coordinator
  if (bchChange > BigInt(546)) {
    tx.addOutput({
      to: fromWallet.address,
      amount: bchChange,
    });
  }

  // Send transaction
  const result = await tx.send();
  const txid = typeof result === 'string' ? result : result.txid;

  return { txid };
}

// Run transfer
transferTokensToManagers().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
