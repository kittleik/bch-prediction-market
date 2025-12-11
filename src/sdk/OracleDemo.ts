/**
 * OracleDemo SDK wrapper
 * Provides typed interface for interacting with the OracleDemo contract
 */

import {
  Contract,
  SignatureTemplate,
  TransactionBuilder,
  type NetworkProvider,
  type Utxo,
} from 'cashscript';
import { sha256, secp256k1 } from '@bitauth/libauth';
import artifact from '../../artifacts/OracleDemo.js';
import { createOracleMessage, signData, type Wallet } from '../../scripts/common.js';

export interface OracleDemoConfig {
  owner: Wallet;
  oracle: Wallet;
  minBlock: bigint;
  targetOutcome: 0 | 1;
}

export class OracleDemoSDK {
  public readonly contract: Contract;
  public readonly config: OracleDemoConfig;
  private readonly provider: NetworkProvider;

  constructor(config: OracleDemoConfig, provider: NetworkProvider) {
    this.config = config;
    this.provider = provider;
    
    // Instantiate the contract with constructor arguments
    this.contract = new Contract(
      artifact,
      [
        config.owner.publicKey,      // ownerPk
        config.oracle.publicKey,     // oraclePk
        config.minBlock,             // minBlock
        BigInt(config.targetOutcome) // targetOutcome
      ],
      { provider }
    );
  }

  /**
   * Get the contract address
   */
  get address(): string {
    return this.contract.address;
  }

  /**
   * Get contract balance
   */
  async getBalance(): Promise<bigint> {
    return this.contract.getBalance();
  }

  /**
   * Get contract UTXOs
   */
  async getUtxos(): Promise<Utxo[]> {
    return this.contract.getUtxos();
  }

  /**
   * Create an oracle signature for a given message
   * This would normally be done by the oracle service, not the SDK
   */
  createOracleSignature(blockHeight: number, price: number, outcome: 0 | 1): {
    message: Uint8Array;
    signature: Uint8Array;
  } {
    const message = createOracleMessage(blockHeight, price, outcome);
    const signature = signData(this.config.oracle.privateKey, message);
    
    return { message, signature };
  }

  /**
   * Spend funds from the contract when oracle confirms target outcome
   * 
   * @param toAddress - Address to send funds to
   * @param oracleBlockHeight - Block height in oracle message
   * @param oraclePrice - Price data in oracle message
   * @param minerFee - Fee to pay miners (default 1000 sats)
   */
  async spend(
    toAddress: string,
    oracleBlockHeight: number,
    oraclePrice: number,
    minerFee: bigint = 1000n
  ): Promise<string> {
    const utxos = await this.contract.getUtxos();
    if (utxos.length === 0) {
      throw new Error('No UTXOs available in contract');
    }

    // Create oracle signature
    const { message, signature } = this.createOracleSignature(
      oracleBlockHeight,
      oraclePrice,
      this.config.targetOutcome
    );

    // Create owner signature template
    const ownerSigTemplate = new SignatureTemplate(this.config.owner.privateKey);

    // Calculate total and output amount
    const totalInput = utxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
    const outputAmount = totalInput - minerFee;

    if (outputAmount <= 546n) {
      throw new Error('Output amount below dust limit');
    }

    // Build and send transaction
    const txBuilder = new TransactionBuilder({ provider: this.provider });

    // Add contract input with unlock function
    for (const utxo of utxos) {
      txBuilder.addInput(
        utxo,
        this.contract.unlock.spend(ownerSigTemplate, signature, message)
      );
    }

    // Add output
    txBuilder.addOutput({ to: toAddress, amount: outputAmount });

    // Set locktime to current block height (required for tx.time check)
    const blockHeight = await this.provider.getBlockHeight();
    txBuilder.setLocktime(blockHeight);

    // Send transaction
    const txDetails = await txBuilder.send();
    return txDetails.txid;
  }

  /**
   * Refund funds after timeout (emergency recovery)
   * 
   * @param toAddress - Address to send funds to
   * @param minerFee - Fee to pay miners (default 1000 sats)
   */
  async refund(toAddress: string, minerFee: bigint = 1000n): Promise<string> {
    const utxos = await this.contract.getUtxos();
    if (utxos.length === 0) {
      throw new Error('No UTXOs available in contract');
    }

    // Create owner signature template
    const ownerSigTemplate = new SignatureTemplate(this.config.owner.privateKey);

    // Calculate total and output amount
    const totalInput = utxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
    const outputAmount = totalInput - minerFee;

    if (outputAmount <= 546n) {
      throw new Error('Output amount below dust limit');
    }

    // Build transaction
    const txBuilder = new TransactionBuilder({ provider: this.provider });

    // Add contract input with refund unlock
    // Set sequence number for relative timelock (BIP 68)
    for (const utxo of utxos) {
      txBuilder.addInput(
        utxo,
        this.contract.unlock.refund(ownerSigTemplate),
        { sequence: 1000 } // 1000 blocks relative timelock
      );
    }

    // Add output
    txBuilder.addOutput({ to: toAddress, amount: outputAmount });

    // Send transaction
    const txDetails = await txBuilder.send();
    return txDetails.txid;
  }

  /**
   * Debug the spend transaction locally without broadcasting
   */
  async debugSpend(
    toAddress: string,
    oracleBlockHeight: number,
    oraclePrice: number,
    minerFee: bigint = 1000n
  ): Promise<unknown> {
    const utxos = await this.contract.getUtxos();
    if (utxos.length === 0) {
      throw new Error('No UTXOs available in contract');
    }

    // Create oracle signature
    const { message, signature } = this.createOracleSignature(
      oracleBlockHeight,
      oraclePrice,
      this.config.targetOutcome
    );

    // Create owner signature template
    const ownerSigTemplate = new SignatureTemplate(this.config.owner.privateKey);

    // Calculate total and output amount
    const totalInput = utxos.reduce((sum, utxo) => sum + utxo.satoshis, 0n);
    const outputAmount = totalInput - minerFee;

    // Build transaction
    const txBuilder = new TransactionBuilder({ provider: this.provider });

    for (const utxo of utxos) {
      txBuilder.addInput(
        utxo,
        this.contract.unlock.spend(ownerSigTemplate, signature, message)
      );
    }

    txBuilder.addOutput({ to: toAddress, amount: outputAmount });

    const blockHeight = await this.provider.getBlockHeight();
    txBuilder.setLocktime(blockHeight);

    // Debug locally
    return txBuilder.debug();
  }
}

/**
 * Factory function to create OracleDemoSDK instance
 */
export function createOracleDemo(
  config: OracleDemoConfig,
  provider: NetworkProvider
): OracleDemoSDK {
  return new OracleDemoSDK(config, provider);
}

