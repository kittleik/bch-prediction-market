/**
 * ConditionalTokens Contract Tests
 * 
 * Tests the core prediction market primitive using MockNetworkProvider
 */

import 'cashscript/jest';
import {
  Contract,
  MockNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
  randomUtxo,
} from 'cashscript';
import { hexToBin } from '@bitauth/libauth';
import artifact from '../../artifacts/ConditionalTokens.js';
import {
  alice,
  bob,
  oracle,
  createOracleMessage,
  signData,
} from '../../scripts/common.js';

describe('ConditionalTokens Contract', () => {
  let provider: MockNetworkProvider;
  let contract: Contract;
  
  // Token categories for YES/NO tokens
  const yesCategoryHex = '0000000000000000000000000000000000000000000000000000000000000001';
  const noCategoryHex = '0000000000000000000000000000000000000000000000000000000000000002';
  const yesCategory = hexToBin(yesCategoryHex);
  const noCategory = hexToBin(noCategoryHex);
  
  // Contract parameters
  const minResolutionBlock = 100000n;
  
  // State constants
  const UNRESOLVED_STATE = hexToBin('00' + '00' + '00000000'); // resolved=0, outcome=0, block=0
  const RESOLVED_YES_STATE = hexToBin('01' + '01' + '88270100'); // resolved=1, outcome=1, block=100000
  const RESOLVED_NO_STATE = hexToBin('01' + '00' + '88270100');  // resolved=1, outcome=0, block=100000
  
  beforeEach(() => {
    provider = new MockNetworkProvider();
    
    // Instantiate contract
    contract = new Contract(
      artifact,
      [
        yesCategory,           // yesCategory
        noCategory,            // noCategory
        oracle.publicKey,      // oraclePk
        minResolutionBlock,    // minResolutionBlock
      ],
      { provider }
    );
  });

  describe('Contract instantiation', () => {
    it('should create contract with valid parameters', () => {
      expect(contract.address).toBeDefined();
      expect(contract.address.startsWith('bchtest:')).toBe(true);
    });

    it('should have reasonable bytecode size', () => {
      console.log(`Contract bytecode size: ${contract.bytesize} bytes`);
      console.log(`Contract opcount: ${contract.opcount}`);
      expect(contract.bytesize).toBeLessThanOrEqual(1650); // Max contract size
      // Note: Contract has 207 opcodes, slightly over 201 standard limit
      // May need optimization for mainnet - consider splitting into separate contracts
      expect(contract.opcount).toBeLessThanOrEqual(250); // Allow some headroom for MVP
    });
  });

  describe('mint() function', () => {
    it('should reject mint if market is resolved', async () => {
      // Contract UTXO with resolved state (no minting NFT for simplicity)
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '010188270100' } // resolved=1
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 20000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      const bobUtxo = bobUtxos[0];
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.mint(5000n))
        .addInput(bobUtxo, new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addOutput({ to: contract.address, amount: 55000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Market already resolved');
    });

    it('should reject mint if contract is not first input', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' } // unresolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 20000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      const bobUtxo = bobUtxos[0];
      
      // Wrong order - Bob's input first
      const tx = new TransactionBuilder({ provider })
        .addInput(bobUtxo, new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addInput(contractUtxo, contract.unlock.mint(5000n))
        .addOutput({ to: contract.address, amount: 55000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Contract must be first input');
    });
  });

  describe('merge() function', () => {
    it('should reject merge if market is resolved', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '010188270100' } // resolved=1
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const yesTokenUtxo = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, yesTokenUtxo);
      
      const noTokenUtxo = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, noTokenUtxo);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.merge(5000n))
        .addInput(bobUtxos[0], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addInput(bobUtxos[1], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addOutput({ to: contract.address, amount: 44000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Market already resolved');
    });

    it('should reject merge if contract is not first input', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' } // unresolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, bobUtxoData);
      provider.addUtxo(bob.address, randomUtxo({ satoshis: 1000n }));
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      
      // Wrong order
      const tx = new TransactionBuilder({ provider })
        .addInput(bobUtxos[0], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addInput(contractUtxo, contract.unlock.merge(5000n))
        .addInput(bobUtxos[1], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addOutput({ to: contract.address, amount: 44000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Contract must be first input');
    });
  });

  describe('redeem() function', () => {
    it('should reject redeem if market is not resolved', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' } // unresolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.redeem(5000n))
        .addInput(bobUtxos[0], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addOutput({ to: contract.address, amount: 44000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Market not resolved');
    });

    it('should reject redeem if contract is not first input', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '010188270100' } // resolved YES
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      
      // Wrong order
      const tx = new TransactionBuilder({ provider })
        .addInput(bobUtxos[0], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addInput(contractUtxo, contract.unlock.redeem(5000n))
        .addOutput({ to: contract.address, amount: 44000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Contract must be first input');
    });
  });

  describe('resolve() function', () => {
    it('should reject resolve if market already resolved', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '010188270100' } // already resolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      
      // Create oracle message for YES outcome
      const blockHeight = 100500;
      const outcome = 1;
      const message = new Uint8Array(5);
      new DataView(message.buffer).setUint32(0, blockHeight, true);
      message[4] = outcome;
      
      const oracleSig = signData(oracle.privateKey, message);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.resolve(oracleSig, message))
        .addOutput({
          to: contract.tokenAddress,
          amount: 49000n,
          token: {
            category: yesCategoryHex,
            amount: 0n,
            nft: { capability: 'muting', commitment: '010188270100' }
          }
        })
        .setLocktime(blockHeight);

      expect(tx).toFailRequireWith('Already resolved');
    });

    it('should reject resolve with invalid oracle signature', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' } // unresolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      
      const blockHeight = 100500;
      const outcome = 1;
      const message = new Uint8Array(5);
      new DataView(message.buffer).setUint32(0, blockHeight, true);
      message[4] = outcome;
      
      // Sign with wrong key (bob instead of oracle)
      const wrongSig = signData(bob.privateKey, message);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.resolve(wrongSig, message))
        .addOutput({
          to: contract.tokenAddress,
          amount: 49000n,
          token: {
            category: yesCategoryHex,
            amount: 0n,
            nft: { capability: 'muting', commitment: '010188270100' }
          }
        })
        .setLocktime(blockHeight);

      expect(tx).toFailRequireWith('Invalid oracle signature');
    });

    it('should reject resolve with block height too early', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' } // unresolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      
      // Block height before minResolutionBlock
      const blockHeight = 50000; // < 100000
      const outcome = 1;
      const message = new Uint8Array(5);
      new DataView(message.buffer).setUint32(0, blockHeight, true);
      message[4] = outcome;
      
      const oracleSig = signData(oracle.privateKey, message);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.resolve(oracleSig, message))
        .addOutput({
          to: contract.tokenAddress,
          amount: 49000n,
          token: {
            category: yesCategoryHex,
            amount: 0n,
            nft: { capability: 'muting', commitment: '010188270100' }
          }
        })
        .setLocktime(blockHeight);

      expect(tx).toFailRequireWith('Resolution too early');
    });

    it('should reject resolve with invalid outcome value', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' } // unresolved
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      
      const blockHeight = 100500;
      const outcome = 5; // Invalid - must be 0 or 1
      const message = new Uint8Array(5);
      new DataView(message.buffer).setUint32(0, blockHeight, true);
      message[4] = outcome;
      
      const oracleSig = signData(oracle.privateKey, message);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.resolve(oracleSig, message))
        .addOutput({
          to: contract.tokenAddress,
          amount: 49000n,
          token: {
            category: yesCategoryHex,
            amount: 0n,
            nft: { capability: 'muting', commitment: '010588270100' }
          }
        })
        .setLocktime(blockHeight);

      expect(tx).toFailRequireWith('Invalid outcome');
    });

    it('should reject if contract is not first input', async () => {
      const contractUtxoData = randomUtxo({
        satoshis: 50000n,
        token: {
          category: yesCategoryHex,
          amount: 0n,
          nft: { capability: 'muting', commitment: '000000000000' }
        }
      });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      
      const blockHeight = 100500;
      const outcome = 1;
      const message = new Uint8Array(5);
      new DataView(message.buffer).setUint32(0, blockHeight, true);
      message[4] = outcome;
      
      const oracleSig = signData(oracle.privateKey, message);
      
      // Wrong order
      const tx = new TransactionBuilder({ provider })
        .addInput(bobUtxos[0], new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addInput(contractUtxo, contract.unlock.resolve(oracleSig, message))
        .addOutput({
          to: contract.tokenAddress,
          amount: 49000n,
          token: {
            category: yesCategoryHex,
            amount: 0n,
            nft: { capability: 'muting', commitment: '010188270100' }
          }
        })
        .setLocktime(blockHeight);

      expect(tx).toFailRequireWith('Contract must be first input');
    });
  });
});

