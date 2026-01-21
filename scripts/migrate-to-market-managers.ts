/**
 * Migration Script: Assign Derivation Indices to Existing Markets
 *
 * This script migrates existing markets to the MarketManager architecture by:
 * 1. Loading all markets without derivation info
 * 2. Sorting by creation date (FIFO for consistent ordering)
 * 3. Assigning sequential derivation indices (binary: 0,1,2..., linked: 0,1,2...)
 * 4. Updating markets in DB with derivation info
 * 5. Setting derivation counters to correct values
 *
 * Requirements:
 * - COORDINATOR_MASTER_SEED environment variable must be set
 * - MongoDB must be running and accessible
 *
 * Usage:
 *   COORDINATOR_MASTER_SEED=<hex> npx tsx scripts/migrate-to-market-managers.ts [--dry-run]
 *
 * Options:
 *   --dry-run    Show what would be done without making changes
 */

import {
  getAllMarketsFromDb,
  getMarketsWithoutDerivation,
  getMarketsWithDerivation,
  updateMarketDerivationInfo,
  setDerivationCounter,
  getDerivationCounterState,
  closeDb,
  type Market,
} from '../src/db/index.js';
import { deriveWallet, isMasterSeedConfigured, getDerivationPath } from '../src/coordinator/walletDerivation.js';

const DRY_RUN = process.argv.includes('--dry-run');

interface MigrationStats {
  totalMarkets: number;
  alreadyMigrated: number;
  binaryToMigrate: number;
  linkedToMigrate: number;
  migrated: number;
  errors: number;
}

async function migrateMarkets(): Promise<void> {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║     Market Manager Migration Script                         ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
  console.log();

  if (DRY_RUN) {
    console.log('🔍 DRY RUN MODE - No changes will be made\n');
  }

  // Check master seed configuration
  if (!isMasterSeedConfigured()) {
    console.error('❌ COORDINATOR_MASTER_SEED environment variable not set or invalid');
    console.error('   Generate one with: openssl rand -hex 32');
    process.exit(1);
  }
  console.log('✓ Master seed configured\n');

  const stats: MigrationStats = {
    totalMarkets: 0,
    alreadyMigrated: 0,
    binaryToMigrate: 0,
    linkedToMigrate: 0,
    migrated: 0,
    errors: 0,
  };

  try {
    // Load current state
    const allMarkets = await getAllMarketsFromDb();
    const alreadyMigrated = await getMarketsWithDerivation();
    const toMigrate = await getMarketsWithoutDerivation();
    const currentCounters = await getDerivationCounterState();

    stats.totalMarkets = allMarkets.length;
    stats.alreadyMigrated = alreadyMigrated.length;

    console.log('📊 Current State:');
    console.log(`   Total markets in database: ${allMarkets.length}`);
    console.log(`   Already migrated: ${alreadyMigrated.length}`);
    console.log(`   Pending migration: ${toMigrate.length}`);
    console.log(`   Current counters: binary=${currentCounters.binary}, linked=${currentCounters.linked}`);
    console.log();

    if (toMigrate.length === 0) {
      console.log('✓ All markets already have derivation info. Nothing to migrate.');
      return;
    }

    // Sort markets by creation date (oldest first for FIFO ordering)
    toMigrate.sort((a, b) => a.created_at - b.created_at);

    // Separate binary markets from linked submarkets
    const binaryMarkets: Market[] = [];
    const linkedMarkets: Market[] = [];

    for (const market of toMigrate) {
      if (market.is_part_of_group && market.group_id) {
        linkedMarkets.push(market);
      } else {
        binaryMarkets.push(market);
      }
    }

    stats.binaryToMigrate = binaryMarkets.length;
    stats.linkedToMigrate = linkedMarkets.length;

    console.log('📋 Migration Plan:');
    console.log(`   Binary markets to migrate: ${binaryMarkets.length}`);
    console.log(`   Linked submarkets to migrate: ${linkedMarkets.length}`);
    console.log();

    // Sort linked markets by group_id then outcome_index for consistent ordering within groups
    linkedMarkets.sort((a, b) => {
      if (a.group_id !== b.group_id) {
        // Sort by group creation (use first market's created_at as proxy)
        return a.created_at - b.created_at;
      }
      // Within same group, sort by outcome index
      return (a.outcome_index ?? 0) - (b.outcome_index ?? 0);
    });

    // Calculate starting indices (after already migrated markets)
    // Count existing derivation indices by type
    let binaryStartIndex = 0;
    let linkedStartIndex = 0;

    for (const market of alreadyMigrated) {
      if (market.wallet_derivation_type === 'binary') {
        binaryStartIndex = Math.max(binaryStartIndex, (market.wallet_derivation_index ?? 0) + 1);
      } else if (market.wallet_derivation_type === 'linked') {
        linkedStartIndex = Math.max(linkedStartIndex, (market.wallet_derivation_index ?? 0) + 1);
      }
    }

    console.log('🔢 Index Assignment:');
    console.log(`   Binary markets will start at index: ${binaryStartIndex}`);
    console.log(`   Linked submarkets will start at index: ${linkedStartIndex}`);
    console.log();

    // Migrate binary markets
    if (binaryMarkets.length > 0) {
      console.log('═══ Migrating Binary Markets ═══');
      let binaryIndex = binaryStartIndex;

      for (const market of binaryMarkets) {
        try {
          const wallet = deriveWallet('binary', binaryIndex);
          const path = getDerivationPath('binary', binaryIndex);

          console.log(`\n  ${market.id}:`);
          console.log(`    Question: ${market.question.substring(0, 50)}...`);
          console.log(`    Created: ${new Date(market.created_at).toISOString()}`);
          console.log(`    Path: ${path}`);
          console.log(`    Address: ${wallet.address}`);
          console.log(`    PKH: ${wallet.publicKeyHashHex}`);

          if (!DRY_RUN) {
            await updateMarketDerivationInfo(market.id, {
              walletDerivationIndex: binaryIndex,
              walletDerivationType: 'binary',
              publicKeyHash: wallet.publicKeyHashHex,
            });
            console.log('    ✓ Updated');
          } else {
            console.log('    [DRY RUN] Would update');
          }

          binaryIndex++;
          stats.migrated++;
        } catch (err) {
          console.error(`    ✗ Error: ${err}`);
          stats.errors++;
        }
      }

      // Update binary counter
      if (!DRY_RUN && binaryIndex > currentCounters.binary) {
        await setDerivationCounter('binary', binaryIndex);
        console.log(`\n  ✓ Binary counter set to: ${binaryIndex}`);
      }
    }

    // Migrate linked submarkets
    if (linkedMarkets.length > 0) {
      console.log('\n═══ Migrating Linked Submarkets ═══');
      let linkedIndex = linkedStartIndex;
      let currentGroupId: string | null = null;

      for (const market of linkedMarkets) {
        try {
          // Log group header when entering new group
          if (market.group_id !== currentGroupId) {
            currentGroupId = market.group_id;
            console.log(`\n  Group: ${market.group_name || market.group_id}`);
          }

          const wallet = deriveWallet('linked', linkedIndex);
          const path = getDerivationPath('linked', linkedIndex);

          console.log(`\n    Submarket ${market.id} (outcome ${market.outcome_index}):`);
          console.log(`      Name: ${market.outcome_name || market.question.substring(0, 40)}...`);
          console.log(`      Path: ${path}`);
          console.log(`      Address: ${wallet.address}`);
          console.log(`      PKH: ${wallet.publicKeyHashHex}`);

          if (!DRY_RUN) {
            await updateMarketDerivationInfo(market.id, {
              walletDerivationIndex: linkedIndex,
              walletDerivationType: 'linked',
              publicKeyHash: wallet.publicKeyHashHex,
            });
            console.log('      ✓ Updated');
          } else {
            console.log('      [DRY RUN] Would update');
          }

          linkedIndex++;
          stats.migrated++;
        } catch (err) {
          console.error(`      ✗ Error: ${err}`);
          stats.errors++;
        }
      }

      // Update linked counter
      if (!DRY_RUN && linkedIndex > currentCounters.linked) {
        await setDerivationCounter('linked', linkedIndex);
        console.log(`\n  ✓ Linked counter set to: ${linkedIndex}`);
      }
    }

    // Summary
    console.log('\n╔════════════════════════════════════════════════════════════╗');
    console.log('║                    Migration Summary                        ║');
    console.log('╚════════════════════════════════════════════════════════════╝');
    console.log(`  Total markets: ${stats.totalMarkets}`);
    console.log(`  Already migrated: ${stats.alreadyMigrated}`);
    console.log(`  Binary migrated: ${stats.binaryToMigrate - stats.errors}`);
    console.log(`  Linked migrated: ${stats.linkedToMigrate}`);
    console.log(`  Errors: ${stats.errors}`);

    if (DRY_RUN) {
      console.log('\n  🔍 DRY RUN - No changes were made');
      console.log('     Run without --dry-run to apply changes');
    } else {
      console.log('\n  ✓ Migration complete!');
    }

    // Verify final state
    if (!DRY_RUN) {
      const finalCounters = await getDerivationCounterState();
      console.log(`\n  Final counters: binary=${finalCounters.binary}, linked=${finalCounters.linked}`);
    }

  } catch (err) {
    console.error('\n❌ Migration failed:', err);
    process.exit(1);
  } finally {
    await closeDb();
  }
}

// Run migration
migrateMarkets().catch((err) => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
