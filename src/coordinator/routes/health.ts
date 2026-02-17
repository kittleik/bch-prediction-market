/**
 * Coordinator Health Routes
 *
 * Health check and configuration endpoints.
 */

import { Hono } from 'hono';
import { binToHex, hash160 } from '@bitauth/libauth';
import { coordinator } from '../../../scripts/common.js';
import { MUSD_CATEGORY_TXID } from '../../config/musd.js';
import { TOTAL_TOKEN_SUPPLY } from '../../sdk/types.js';
import { getMarketRegistry } from '../state.js';
import { getFeeWalletAddress, FEE_WALLET_PKH_HEX } from '../../config/feeWallet.js';

export const healthRoutes = new Hono();

/**
 * GET / - Health check
 */
healthRoutes.get('/', (c) => {
  const marketRegistry = getMarketRegistry();
  const allMarkets = Array.from(marketRegistry.values());
  const active = allMarkets.filter(m => m.status === 'active').length;
  const pending = allMarkets.filter(m => m.status === 'pending').length;

  return c.json({
    service: 'BCH Prediction Market - Coordinator API',
    status: 'running',
    network: 'chipnet',
    coordinator: coordinator.address,
    markets: {
      total: marketRegistry.size,
      active,
      pending, // Legacy - should be 0 for new markets
    },
    architecture: 'instant-premint',
    tokenSupply: TOTAL_TOKEN_SUPPLY.toString(),
  });
});

/**
 * GET /config - Coordinator config (for MintingOrder covenants)
 */
healthRoutes.get('/config', (c) => {
  // Get coordinator's public key hash (needed for MintingOrder covenants)
  const coordinatorPkh = binToHex(hash160(coordinator.publicKey));

  return c.json({
    network: 'chipnet',
    coordinatorAddress: coordinator.address,
    coordinatorTokenAddress: coordinator.tokenAddress,
    coordinatorPkh,
    musdCategory: MUSD_CATEGORY_TXID,
  });
});

/**
 * GET /coordinator - Coordinator info with balance
 */
healthRoutes.get('/coordinator', async (c) => {
  try {
    const { fetchBalance } = await import('../../wallet/electrum.js');
    const balance = await fetchBalance(coordinator.address);

    return c.json({
      address: coordinator.address,
      tokenAddress: coordinator.tokenAddress,
      balance: {
        satoshis: balance.satoshis.toString(),
        utxoCount: balance.utxoCount,
      },
      architecture: 'on-the-fly-minting',
    });
  } catch (error: any) {
    return c.json({
      address: coordinator.address,
      tokenAddress: coordinator.tokenAddress,
      balanceError: error.message,
      architecture: 'on-the-fly-minting',
    });
  }
});

/**
 * GET /fee-wallet - Fee wallet info with balance
 */
healthRoutes.get('/fee-wallet', async (c) => {
  const address = getFeeWalletAddress();
  try {
    const { fetchBalance } = await import('../../wallet/electrum.js');
    const balance = await fetchBalance(address);

    return c.json({
      address,
      pkh: FEE_WALLET_PKH_HEX,
      balance: {
        satoshis: balance.satoshis.toString(),
        utxoCount: balance.utxoCount,
      },
    });
  } catch (error: any) {
    return c.json({
      address,
      pkh: FEE_WALLET_PKH_HEX,
      balanceError: error.message,
    });
  }
});
