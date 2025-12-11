/**
 * BCH Prediction Market - Coordinator API Server
 * 
 * Backend service that runs with coordinator credentials.
 * Handles market creation and token distribution.
 * 
 * Run: npm run coordinator
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { 
  ElectrumNetworkProvider, 
  TransactionBuilder, 
  SignatureTemplate 
} from 'cashscript';
import { coordinator, oracle, hexToBin } from '../../scripts/common.js';
import { createMarketFactory } from '../sdk/MarketFactory.js';

const app = new Hono();

// Enable CORS for frontend
app.use('*', cors());

// Electrum provider
const provider = new ElectrumNetworkProvider('chipnet');

// In-memory market registry (would use DB in production)
const marketRegistry = new Map<string, StoredMarket>();

interface StoredMarket {
  id: string;
  question: string;
  contractAddress: string;
  tokenAddress: string;
  yesCategory: string;        // Token category (hex, little-endian)
  yesCategoryTxid: string;    // Genesis txid for YES tokens
  noCategory: string;         // Token category (hex, little-endian)
  noCategoryTxid: string;     // Genesis txid for NO tokens
  oraclePk: string;
  minResolutionBlock: number;
  tokenSupply: string;
  createdAt: string;
  status: 'active' | 'resolved';
  outcome?: 'yes' | 'no';
}

// Health check
app.get('/', (c) => {
  return c.json({ 
    service: 'BCH Prediction Market - Coordinator API',
    status: 'running',
    network: 'chipnet',
    coordinator: coordinator.address,
    markets: marketRegistry.size,
  });
});

// List all markets
app.get('/markets', (c) => {
  const markets = Array.from(marketRegistry.values());
  return c.json(markets);
});

// Get single market
app.get('/markets/:id', (c) => {
  const id = c.req.param('id');
  const market = marketRegistry.get(id);
  
  if (!market) {
    return c.json({ error: 'Market not found' }, 404);
  }
  
  return c.json(market);
});

// Create a new market
app.post('/markets', async (c) => {
  try {
    const body = await c.req.json();
    const { question, minResolutionBlock = 0 } = body;
    
    if (!question) {
      return c.json({ error: 'Question is required' }, 400);
    }
    
    console.log('\n[Coordinator] Creating new market...');
    console.log(`Question: ${question}`);
    
    // Create market using coordinator wallet
    const factory = createMarketFactory('chipnet', coordinator);
    
    const result = await factory.createMarket({
      question,
      oraclePk: oracle.publicKey,
      minResolutionBlock,
      initialFunding: 10000n,
    });
    
    // Store in registry with genesis info for token transfers
    const storedMarket: StoredMarket = {
      id: result.market.id,
      question,
      contractAddress: result.market.address,
      tokenAddress: result.market.tokenAddress,
      yesCategory: result.market.yesCategory.categoryHex,
      yesCategoryTxid: result.market.yesCategory.genesisTxid,
      noCategory: result.market.noCategory.categoryHex,
      noCategoryTxid: result.market.noCategory.genesisTxid,
      oraclePk: Buffer.from(oracle.publicKey).toString('hex'),
      minResolutionBlock,
      tokenSupply: result.market.tokenSupply?.toString() || '1000000000',
      createdAt: new Date().toISOString(),
      status: 'active',
    };
    
    marketRegistry.set(storedMarket.id, storedMarket);
    
    console.log(`[Coordinator] Market created: ${storedMarket.id}`);
    console.log(`Contract: ${storedMarket.contractAddress}`);
    console.log(`YES category txid: ${storedMarket.yesCategoryTxid}`);
    console.log(`NO category txid: ${storedMarket.noCategoryTxid}`);
    
    return c.json({
      success: true,
      market: storedMarket,
      transactions: {
        deploy: result.deployTxid,
        yesGenesis: result.yesGenesis.txid,
        noGenesis: result.noGenesis.txid,
      },
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Market creation failed:', error);
    return c.json({ 
      error: 'Market creation failed',
      message: error.message,
    }, 500);
  }
});

// Buy tokens from coordinator (sends YES or NO tokens)
app.post('/markets/:id/buy', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { amount, tokenType, recipientTokenAddress } = body;
    
    const market = marketRegistry.get(id);
    if (!market) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    if (!amount || !recipientTokenAddress || !tokenType) {
      return c.json({ 
        error: 'Missing required fields',
        required: ['amount', 'tokenType (yes/no)', 'recipientTokenAddress'],
      }, 400);
    }
    
    if (tokenType !== 'yes' && tokenType !== 'no') {
      return c.json({ error: 'tokenType must be "yes" or "no"' }, 400);
    }
    
    const tokenAmount = BigInt(amount);
    if (tokenAmount <= 0n || tokenAmount > 1000000n) {
      return c.json({ error: 'Amount must be between 1 and 1,000,000' }, 400);
    }
    
    console.log(`\n[Coordinator] Processing buy order...`);
    console.log(`Market: ${id}`);
    console.log(`Token: ${tokenType.toUpperCase()}`);
    console.log(`Amount: ${tokenAmount}`);
    console.log(`Recipient: ${recipientTokenAddress}`);
    
    // Get coordinator's token UTXOs
    const tokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
    
    // Find the correct token UTXO based on type
    const categoryTxid = tokenType === 'yes' ? market.yesCategoryTxid : market.noCategoryTxid;
    
    const tokenUtxo = tokenUtxos.find(u => 
      u.token?.category === categoryTxid &&
      !u.token?.nft &&  // Fungible only
      u.token?.amount >= tokenAmount
    );
    
    if (!tokenUtxo) {
      // Log available tokens for debugging
      console.log('[Coordinator] Available token UTXOs:');
      tokenUtxos.forEach(u => {
        if (u.token && !u.token.nft) {
          console.log(`  Category: ${u.token.category}, Amount: ${u.token.amount}`);
        }
      });
      console.log(`Looking for: ${categoryTxid}`);
      
      return c.json({ 
        error: `Insufficient ${tokenType.toUpperCase()} tokens`,
        message: 'Coordinator does not have enough tokens',
      }, 400);
    }
    
    console.log(`[Coordinator] Found token UTXO: ${tokenUtxo.txid}:${tokenUtxo.vout} (${tokenUtxo.token?.amount} tokens)`);
    
    // Get BCH UTXO for fees
    const bchUtxos = await provider.getUtxos(coordinator.address);
    const feeUtxo = bchUtxos.find(u => u.satoshis >= 2000n && !u.token);
    
    if (!feeUtxo) {
      return c.json({ error: 'Coordinator needs BCH for fees' }, 500);
    }
    
    // Build token transfer transaction
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);
    
    const tx = new TransactionBuilder({ provider })
      .addInput(tokenUtxo, sigTemplate.unlockP2PKH())
      .addInput(feeUtxo, sigTemplate.unlockP2PKH())
      // Output 0: Tokens to recipient
      .addOutput({
        to: recipientTokenAddress,
        amount: 1000n, // Dust for token output
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenAmount,
        },
      });
    
    // Token change (if any)
    const tokenChange = tokenUtxo.token!.amount - tokenAmount;
    if (tokenChange > 0n) {
      tx.addOutput({
        to: coordinator.tokenAddress,
        amount: 1000n,
        token: {
          category: tokenUtxo.token!.category,
          amount: tokenChange,
        },
      });
    }
    
    // BCH change
    const fee = 500n;
    const bchChange = feeUtxo.satoshis + tokenUtxo.satoshis - 1000n - (tokenChange > 0n ? 1000n : 0n) - fee;
    if (bchChange > 546n) {
      tx.addOutput({
        to: coordinator.address,
        amount: bchChange,
      });
    }
    
    // Send transaction
    const result = await tx.send();
    const txid = typeof result === 'string' ? result : result.txid;
    
    console.log(`[Coordinator] Token transfer TX: ${txid}`);
    console.log(`[Coordinator] Sent ${tokenAmount} ${tokenType.toUpperCase()} tokens to ${recipientTokenAddress}`);
    
    return c.json({
      success: true,
      txid,
      tokenType,
      amount: tokenAmount.toString(),
      recipient: recipientTokenAddress,
      explorerUrl: `https://chipnet.imaginary.cash/tx/${txid}`,
    });
    
  } catch (error: any) {
    console.error('[Coordinator] Buy failed:', error);
    return c.json({ 
      error: 'Token transfer failed',
      message: error.message,
    }, 500);
  }
});

// Get coordinator's token balances for a market
app.get('/markets/:id/supply', async (c) => {
  try {
    const id = c.req.param('id');
    const market = marketRegistry.get(id);
    
    if (!market) {
      return c.json({ error: 'Market not found' }, 404);
    }
    
    // Get coordinator's token UTXOs
    const tokenUtxos = await provider.getUtxos(coordinator.tokenAddress);
    
    // Calculate supply for each token type
    let yesSupply = 0n;
    let noSupply = 0n;
    
    for (const utxo of tokenUtxos) {
      if (utxo.token && !utxo.token.nft) {
        if (utxo.token.category === market.yesCategoryTxid) {
          yesSupply += utxo.token.amount;
        } else if (utxo.token.category === market.noCategoryTxid) {
          noSupply += utxo.token.amount;
        }
      }
    }
    
    return c.json({
      marketId: id,
      yesSupply: yesSupply.toString(),
      noSupply: noSupply.toString(),
      yesCategoryTxid: market.yesCategoryTxid,
      noCategoryTxid: market.noCategoryTxid,
    });
    
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

// Get coordinator info
app.get('/coordinator', async (c) => {
  try {
    const { fetchBalance } = await import('../wallet/electrum.js');
    const balance = await fetchBalance(coordinator.address);
    
    return c.json({
      address: coordinator.address,
      tokenAddress: coordinator.tokenAddress,
      balance: {
        satoshis: balance.satoshis.toString(),
        utxoCount: balance.utxoCount,
      },
    });
  } catch (error: any) {
    return c.json({
      address: coordinator.address,
      tokenAddress: coordinator.tokenAddress,
      balanceError: error.message,
    });
  }
});

// Start server
const PORT = 3002;

console.log('╔════════════════════════════════════════╗');
console.log('║ BCH Prediction Market - Coordinator    ║');
console.log('╚════════════════════════════════════════╝');
console.log(`\nNetwork: Chipnet`);
console.log(`Coordinator: ${coordinator.address}`);
console.log(`Oracle: ${oracle.address}`);
console.log(`\nStarting server on port ${PORT}...`);

serve({
  fetch: app.fetch,
  port: PORT,
});

console.log(`\n✅ Coordinator API running at http://localhost:${PORT}`);
console.log('\nEndpoints:');
console.log('  GET  /               - Health check');
console.log('  GET  /markets        - List all markets');
console.log('  POST /markets        - Create new market');
console.log('  GET  /markets/:id    - Get market details');
console.log('  POST /markets/:id/buy - Buy tokens');
console.log('  GET  /markets/:id/supply - Get coordinator token supply');
console.log('  GET  /coordinator    - Coordinator info');
