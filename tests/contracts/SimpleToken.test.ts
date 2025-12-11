/**
 * SimpleToken Contract Tests
 * 
 * Tests CashTokens minting and redemption patterns using MockNetworkProvider
 * 
 * Note: These tests verify the basic contract logic. Full CashTokens testing
 * requires proper token genesis on chipnet due to the complexity of
 * tokenCategory handling.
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
import artifact from '../../artifacts/SimpleToken.js';
import { alice, bob } from '../../scripts/common.js';

describe('SimpleToken Contract', () => {
  let provider: MockNetworkProvider;
  let contract: Contract;
  
  // Token category (32 bytes) - simulates a token genesis txid
  // Note: In production, this comes from the genesis transaction's txid (reversed)
  const tokenCategoryHex = '0000000000000000000000000000000000000000000000000000000000000001';
  const tokenCategory = hexToBin(tokenCategoryHex);
  
  beforeEach(() => {
    provider = new MockNetworkProvider();
    
    // Instantiate contract with token category and admin
    contract = new Contract(
      artifact,
      [
        tokenCategory,       // tokenCategory
        alice.publicKey,     // adminPk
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
    });
  });

  describe('mint() function', () => {
    it('should reject mint without minting NFT (no tokens at all)', async () => {
      // Contract UTXO without any tokens
      const contractUtxoData = randomUtxo({ satoshis: 10000n });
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
        .addOutput({ to: contract.address, amount: 15000n })
        .addOutput({ to: bob.address, amount: 4000n });

      // Should fail because no minting NFT is present
      expect(tx).toFailRequireWith('Missing minting NFT');
    });

    it('should reject if contract not first input', async () => {
      // Contract UTXO without tokens
      const contractUtxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const bobUtxoData = randomUtxo({ satoshis: 20000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      const bobUtxo = bobUtxos[0];
      
      // Put Bob's input FIRST (wrong order)
      const tx = new TransactionBuilder({ provider })
        .addInput(bobUtxo, new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addInput(contractUtxo, contract.unlock.mint(5000n))
        .addOutput({ to: contract.address, amount: 15000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Contract must be first input');
    });

    // Note: Full minting tests with correct token category require actual
    // token genesis on chipnet. MockNetworkProvider token handling has
    // limitations with tokenCategory matching.
  });

  describe('redeem() function', () => {
    it('should reject redeem without minting NFT in contract', async () => {
      // Contract UTXO without minting NFT
      const contractUtxoData = randomUtxo({ satoshis: 50000n });
      provider.addUtxo(contract.address, contractUtxoData);
      
      // Bob has regular UTXO (simulating token holder)
      const bobUtxoData = randomUtxo({ satoshis: 1000n });
      provider.addUtxo(bob.address, bobUtxoData);
      
      const contractUtxos = await contract.getUtxos();
      const contractUtxo = contractUtxos[0];
      const bobUtxos = await provider.getUtxos(bob.address);
      const bobUtxo = bobUtxos[0];
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.redeem(5000n))
        .addInput(bobUtxo, new SignatureTemplate(bob.privateKey).unlockP2PKH())
        .addOutput({ to: contract.address, amount: 44000n })
        .addOutput({ to: bob.address, amount: 4000n });

      expect(tx).toFailRequireWith('Missing minting NFT');
    });

    // Note: Full redemption tests require actual token setup on chipnet
  });

  describe('adminWithdraw() function', () => {
    it('should reject non-admin withdrawal (signature check)', async () => {
      // Contract UTXO without tokens (simplified test for signature)
      const contractUtxoData = randomUtxo({ satoshis: 50000n });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const contractUtxos = await contract.getUtxos();
      const contractUtxo = contractUtxos[0];
      
      // Bob (not admin) tries to withdraw
      const bobSig = new SignatureTemplate(bob.privateKey);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.adminWithdraw(bobSig, 10000n))
        .addOutput({ to: contract.address, amount: 39000n })
        .addOutput({ to: bob.address, amount: 10000n });

      // Should fail signature check BEFORE the minting NFT check
      expect(tx).toFailRequireWith('Invalid admin signature');
    });

    it('should reject admin withdrawal without minting NFT', async () => {
      // Contract UTXO without minting NFT
      const contractUtxoData = randomUtxo({ satoshis: 50000n });
      provider.addUtxo(contract.address, contractUtxoData);
      
      const contractUtxos = await contract.getUtxos();
      const contractUtxo = contractUtxos[0];
      
      const adminSig = new SignatureTemplate(alice.privateKey);
      
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.adminWithdraw(adminSig, 10000n))
        .addOutput({ to: contract.address, amount: 39000n })
        .addOutput({ to: alice.address, amount: 10000n });

      // With valid admin signature, should fail on minting NFT check
      expect(tx).toFailRequireWith('Missing minting NFT');
    });

    // Note: Full admin withdrawal tests require actual token setup on chipnet
  });
});

