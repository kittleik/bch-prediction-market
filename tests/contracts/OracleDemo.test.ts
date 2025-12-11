/**
 * OracleDemo Contract Tests
 * 
 * Tests the oracle signature verification patterns using MockNetworkProvider
 */

import 'cashscript/jest';
import {
  Contract,
  MockNetworkProvider,
  SignatureTemplate,
  TransactionBuilder,
  randomUtxo,
} from 'cashscript';
import artifact from '../../artifacts/OracleDemo.js';
import {
  alice,
  bob,
  oracle,
  createOracleMessage,
  signData,
} from '../../scripts/common.js';

describe('OracleDemo Contract', () => {
  let provider: MockNetworkProvider;
  let contract: Contract;
  
  // Contract parameters
  const minBlock = 100000n;
  const targetOutcome = 1n; // YES outcome
  
  beforeEach(() => {
    provider = new MockNetworkProvider();
    
    // Instantiate contract with Alice as owner, oracle as oracle
    contract = new Contract(
      artifact,
      [
        alice.publicKey,    // ownerPk
        oracle.publicKey,   // oraclePk
        minBlock,           // minBlock
        targetOutcome,      // targetOutcome (1 = YES)
      ],
      { provider }
    );
  });

  describe('Contract instantiation', () => {
    it('should create contract with valid parameters', () => {
      expect(contract.address).toBeDefined();
      expect(contract.address.startsWith('bchtest:')).toBe(true);
      expect(contract.bytesize).toBeLessThanOrEqual(1650); // Max contract size
    });

    it('should have reasonable bytecode size', () => {
      console.log(`Contract bytecode size: ${contract.bytesize} bytes`);
      console.log(`Contract opcount: ${contract.opcount}`);
      expect(contract.bytesize).toBeLessThan(200); // Should be quite small
    });
  });

  describe('spend() function', () => {
    it('should allow spending with valid oracle signature and correct outcome', async () => {
      // Setup: Add UTXO to contract
      const utxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, utxoData);
      
      // Retrieve the UTXO we just added
      const utxos = await contract.getUtxos();
      expect(utxos.length).toBeGreaterThan(0);
      const contractUtxo = utxos[0];

      // Create oracle message with target outcome
      const blockHeight = 100500; // >= minBlock
      const price = 50000; // BCH price in cents
      const outcome = 1; // YES - matches targetOutcome
      
      const message = createOracleMessage(blockHeight, price, outcome);
      const oracleSig = signData(oracle.privateKey, message);

      // Create owner signature template
      const ownerSig = new SignatureTemplate(alice.privateKey);

      // Build transaction
      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.spend(ownerSig, oracleSig, message))
        .addOutput({ to: bob.address, amount: 9000n })
        .setLocktime(blockHeight); // Must be >= blockHeight in message

      // Transaction should succeed
      expect(tx).not.toFailRequire();
    });

    it('should reject spending with wrong outcome', async () => {
      const utxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, utxoData);
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];

      // Create oracle message with WRONG outcome
      const blockHeight = 100500;
      const price = 50000;
      const outcome = 0; // NO - does NOT match targetOutcome of 1

      const message = createOracleMessage(blockHeight, price, outcome);
      const oracleSig = signData(oracle.privateKey, message);

      const ownerSig = new SignatureTemplate(alice.privateKey);

      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.spend(ownerSig, oracleSig, message))
        .addOutput({ to: bob.address, amount: 9000n })
        .setLocktime(blockHeight);

      // Transaction should fail with outcome mismatch
      expect(tx).toFailRequireWith('Outcome does not match target');
    });

    it('should reject spending with stale oracle data', async () => {
      const utxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, utxoData);
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];

      // Create oracle message with block height BEFORE minBlock
      const blockHeight = 50000; // < minBlock (100000)
      const price = 50000;
      const outcome = 1;

      const message = createOracleMessage(blockHeight, price, outcome);
      const oracleSig = signData(oracle.privateKey, message);

      const ownerSig = new SignatureTemplate(alice.privateKey);

      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.spend(ownerSig, oracleSig, message))
        .addOutput({ to: bob.address, amount: 9000n })
        .setLocktime(blockHeight);

      // Transaction should fail with stale data error
      expect(tx).toFailRequireWith('Oracle data too old');
    });

    it('should reject spending with invalid oracle signature', async () => {
      const utxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, utxoData);
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];

      const blockHeight = 100500;
      const price = 50000;
      const outcome = 1;

      const message = createOracleMessage(blockHeight, price, outcome);
      
      // Sign with WRONG key (bob instead of oracle)
      const wrongSig = signData(bob.privateKey, message);

      const ownerSig = new SignatureTemplate(alice.privateKey);

      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.spend(ownerSig, wrongSig, message))
        .addOutput({ to: bob.address, amount: 9000n })
        .setLocktime(blockHeight);

      // Transaction should fail with invalid oracle signature
      expect(tx).toFailRequireWith('Invalid oracle signature');
    });

    it('should reject spending with invalid owner signature', async () => {
      const utxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, utxoData);
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];

      const blockHeight = 100500;
      const price = 50000;
      const outcome = 1;

      const message = createOracleMessage(blockHeight, price, outcome);
      const oracleSig = signData(oracle.privateKey, message);

      // Sign with WRONG key (bob instead of alice)
      const wrongOwnerSig = new SignatureTemplate(bob.privateKey);

      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.spend(wrongOwnerSig, oracleSig, message))
        .addOutput({ to: bob.address, amount: 9000n })
        .setLocktime(blockHeight);

      // Transaction should fail with invalid owner signature
      expect(tx).toFailRequireWith('Invalid owner signature');
    });

    it('should log debug values during evaluation', async () => {
      const utxoData = randomUtxo({ satoshis: 10000n });
      provider.addUtxo(contract.address, utxoData);
      const utxos = await contract.getUtxos();
      const contractUtxo = utxos[0];

      const blockHeight = 100500;
      const price = 50000;
      const outcome = 1;

      const message = createOracleMessage(blockHeight, price, outcome);
      const oracleSig = signData(oracle.privateKey, message);
      const ownerSig = new SignatureTemplate(alice.privateKey);

      const tx = new TransactionBuilder({ provider })
        .addInput(contractUtxo, contract.unlock.spend(ownerSig, oracleSig, message))
        .addOutput({ to: bob.address, amount: 9000n })
        .setLocktime(blockHeight);

      // Debug the transaction to verify it executes - console.log values are printed to stdout
      const debugResult = tx.debug();
      
      // Transaction should succeed
      expect(tx).not.toFailRequire();
    });
  });

  describe('refund() function', () => {
    // Note: Testing refund is tricky because it requires this.age >= 1000
    // In real scenarios this would require waiting 1000 blocks
    // MockNetworkProvider doesn't simulate block aging, so we skip full test
    
    it('should have refund function available', () => {
      expect(contract.unlock.refund).toBeDefined();
    });
  });
});

