/**
 * BCH Prediction Market - WalletConnect Client
 * 
 * Handles WalletConnect v2 connection for BCH wallets.
 * Uses the BCH-specific 'wc2-bch-bcr' protocol.
 */

import SignClient from '@walletconnect/sign-client';
import {
  stringify,
  secp256k1,
  binToHex,
  hexToBin,
  utf8ToBin,
  sha256,
  hash160,
  encodeCashAddress,
  CashAddressType,
} from '@bitauth/libauth';

// =============================================================================
// Configuration
// =============================================================================

// WalletConnect Project ID - Get one at https://cloud.walletconnect.com/
const PROJECT_ID = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || 'bch-prediction-market-dev';

// BCH chain IDs for WalletConnect
// Note: Paytaca expects 'bch:chipnet' for testnet, not 'bch:bchtest'
export const BCH_CHAINS = {
  mainnet: 'bch:bitcoincash',
  chipnet: 'bch:chipnet',  // Paytaca-compatible chipnet chain ID
} as const;

// Default to chipnet for development
export const DEFAULT_CHAIN = BCH_CHAINS.chipnet;

// BCH WalletConnect methods
export const BCH_METHODS = [
  'bch_getAddresses',
  'bch_signMessage', 
  'bch_signTransaction',
] as const;

// BCH WalletConnect events
export const BCH_EVENTS = [
  'addressesChanged',
] as const;

// =============================================================================
// Types
// =============================================================================

export interface WcAddress {
  address: string;
  tokenAddress?: string;
  /** Public key (set after signing operation that recovers it) */
  publicKey?: string;
}

export interface SignedTxObject {
  signedTransaction: string;
  signedTransactionHash: string;
}

export interface WcTransactionObject {
  transaction: any; // LibAuth TransactionCommon
  sourceOutputs: any[];
  broadcast?: boolean;
  userPrompt?: string;
}

export interface SignMessageParams {
  message: string;
  address: string;
}

export interface SignMessageResult {
  signature: string;
  publicKey: string;
}

export interface ConnectionCallbacks {
  onUri?: (uri: string) => void;
  onConnected?: (addresses: WcAddress[]) => void;
  onError?: (error: Error) => void;
}

// =============================================================================
// Singleton State
// =============================================================================

let signClient: SignClient | null = null;
let currentSession: any = null;
let currentChain: string = DEFAULT_CHAIN;
let pendingUri: string | null = null;

// =============================================================================
// Initialization
// =============================================================================

/**
 * Initialize WalletConnect SignClient
 */
export async function initWalletConnect(): Promise<SignClient> {
  if (signClient) {
    return signClient;
  }

  console.log('[WC] Initializing WalletConnect...');

  signClient = await SignClient.init({
    projectId: PROJECT_ID,
    metadata: {
      name: 'BCH Predict',
      description: 'Decentralized Prediction Market on Bitcoin Cash',
      url: window.location.origin,
      icons: [`${window.location.origin}/favicon.ico`],
    },
  });

  // Set up event listeners
  setupEventListeners();

  // Check for existing session
  const sessions = signClient.session.getAll();
  if (sessions.length > 0) {
    currentSession = sessions[0];
    console.log('[WC] Restored existing session:', currentSession.topic);
  }

  console.log('[WC] Initialized successfully');
  return signClient;
}

/**
 * Set up WalletConnect event listeners
 */
function setupEventListeners(): void {
  if (!signClient) return;

  signClient.on('session_event', (event) => {
    console.log('[WC] Session event:', event);
  });

  signClient.on('session_update', ({ topic, params }) => {
    console.log('[WC] Session updated:', topic);
    const session = signClient!.session.get(topic);
    currentSession = session;
  });

  signClient.on('session_delete', ({ topic }) => {
    console.log('[WC] Session deleted:', topic);
    if (currentSession?.topic === topic) {
      currentSession = null;
    }
  });
}

// =============================================================================
// Connection
// =============================================================================

/**
 * Connect to a BCH wallet via WalletConnect
 * Returns the pairing URI for QR code display
 */
export async function connect(
  chain: string = DEFAULT_CHAIN,
  callbacks?: ConnectionCallbacks
): Promise<WcAddress[]> {
  const client = await initWalletConnect();
  currentChain = chain;

  try {
    console.log('[WC] Creating connection proposal...');
    
    // Create connection proposal - this generates the URI immediately
    const { uri, approval } = await client.connect({
      requiredNamespaces: {
        bch: {
          methods: [...BCH_METHODS],
          chains: [chain],
          events: [...BCH_EVENTS],
        },
      },
    });

    // URI should be available immediately (before relay communication)
    if (uri) {
      pendingUri = uri;
      console.log('[WC] Pairing URI generated:', uri.substring(0, 50) + '...');
      callbacks?.onUri?.(uri);
    } else {
      throw new Error('Failed to generate pairing URI');
    }

    // Wait for wallet approval (this is where relay communication happens)
    console.log('[WC] Waiting for wallet to scan QR code and approve...');
    const session = await approval();
    currentSession = session;
    pendingUri = null;

    console.log('[WC] Connected! Session:', session.topic);

    // Get addresses from session
    const addresses = getAddressesFromSession(session, chain);
    callbacks?.onConnected?.(addresses);
    return addresses;

  } catch (error: any) {
    pendingUri = null;
    console.error('[WC] Connection failed:', error);
    callbacks?.onError?.(error);
    throw error;
  }
}

/**
 * Get the current pending pairing URI
 */
export function getPendingUri(): string | null {
  return pendingUri;
}

/**
 * Cancel a pending connection attempt
 * This clears the pending URI but doesn't abort the underlying WC request
 * (it will timeout on its own)
 */
export function cancelPendingConnection(): void {
  console.log('[WC] Canceling pending connection');
  pendingUri = null;
}

/**
 * Disconnect current session
 */
export async function disconnect(): Promise<void> {
  if (!signClient || !currentSession) {
    return;
  }

  try {
    await signClient.disconnect({
      topic: currentSession.topic,
      reason: {
        code: 6000,
        message: 'User disconnected',
      },
    });
    currentSession = null;
    console.log('[WC] Disconnected');
  } catch (error) {
    console.error('[WC] Disconnect error:', error);
    currentSession = null;
  }
}

/**
 * Check if connected
 */
export function isConnected(): boolean {
  return !!currentSession;
}

/**
 * Get current session
 */
export function getSession(): any {
  return currentSession;
}

/**
 * Get the chain ID from the session's namespaces
 * This is important because the session may have been created with a different chain ID
 */
function getSessionChainId(session: any): string {
  const namespace = session.namespaces?.bch;
  if (!namespace?.accounts || namespace.accounts.length === 0) {
    return currentChain; // Fallback to default
  }
  
  // Account format: "bch:chipnet:qz..." or "bch:bchtest:qz..."
  const firstAccount = namespace.accounts[0];
  const parts = firstAccount.split(':');
  if (parts.length >= 2) {
    return `${parts[0]}:${parts[1]}`; // e.g., "bch:chipnet"
  }
  return currentChain;
}

/**
 * Extract addresses from session namespaces
 */
export function getAddressesFromSession(session?: any): WcAddress[] {
  const sess = session || currentSession;
  if (!sess) {
    return [];
  }
  
  const namespace = sess.namespaces?.bch;
  if (!namespace?.accounts) {
    return [];
  }

  // Accounts format: "bch:chipnet:qz..." or "bch:mainnet:qz..."
  // We need to convert to proper CashAddress format: "bchtest:qz..." or "bitcoincash:qz..."
  return namespace.accounts.map((account: string) => {
    const parts = account.split(':');
    // parts[0] = "bch", parts[1] = network, parts[2...] = address parts
    const network = parts[1];
    const addressPart = parts.slice(2).join(':');
    
    // Map network to CashAddress prefix
    const prefix = network === 'mainnet' ? 'bitcoincash' : 'bchtest';
    const address = `${prefix}:${addressPart}`;
    
    return { address };
  });
}

// =============================================================================
// Signing Methods
// =============================================================================

/**
 * Get addresses from connected wallet
 */
export async function getAddresses(): Promise<WcAddress[]> {
  if (!signClient || !currentSession) {
    throw new Error('Not connected');
  }

  // Use the chain ID from the session, not the default
  const sessionChain = getSessionChainId(currentSession);
  
  try {
    const result = await signClient.request({
      topic: currentSession.topic,
      chainId: sessionChain,
      request: {
        method: 'bch_getAddresses',
        params: {},
      },
    });

    return result as WcAddress[];
  } catch (error) {
    console.error('[WC] getAddresses failed:', error);
    // Fallback to session addresses
    return getAddressesFromSession(currentSession);
  }
}

/**
 * Recover public key from a Bitcoin signed message.
 *
 * Bitcoin message signatures are 65 bytes:
 * - Byte 0: Recovery header (27-34 for uncompressed, 31-34 for compressed)
 * - Bytes 1-32: r component of signature
 * - Bytes 33-64: s component of signature
 *
 * The message is hashed as: sha256(sha256(prefix + message))
 * Where prefix = "Bitcoin Signed Message:\n" + varint(message.length)
 *
 * @param message The original message that was signed
 * @param signatureBase64 The base64-encoded signature
 * @param expectedAddress Optional address to verify the recovered key against
 */
function recoverPublicKeyFromSignature(
  message: string,
  signatureBase64: string,
  expectedAddress?: string
): string | null {
  try {
    // Decode base64 signature
    const sigBytes = Uint8Array.from(atob(signatureBase64), c => c.charCodeAt(0));

    if (sigBytes.length !== 65) {
      console.warn('[WC] Invalid signature length for recovery:', sigBytes.length);
      return null;
    }

    // Extract recovery header and signature components
    const header = sigBytes[0];
    const r = sigBytes.slice(1, 33);
    const s = sigBytes.slice(33, 65);

    // Create Bitcoin message hash
    // Format: <prefix_length_varint><prefix><message_length_varint><message>
    const prefix = 'Bitcoin Signed Message:\n';
    const prefixBytes = utf8ToBin(prefix);
    const messageBytes = utf8ToBin(message);

    // Varint encode both lengths
    const prefixLengthVarint = encodeVarint(prefixBytes.length); // Should be 0x18 (24)
    const messageLengthVarint = encodeVarint(messageBytes.length);

    // Full message: prefix_length + prefix + message_length + message
    const fullMessage = new Uint8Array(
      prefixLengthVarint.length + prefixBytes.length + messageLengthVarint.length + messageBytes.length
    );
    let offset = 0;
    fullMessage.set(prefixLengthVarint, offset);
    offset += prefixLengthVarint.length;
    fullMessage.set(prefixBytes, offset);
    offset += prefixBytes.length;
    fullMessage.set(messageLengthVarint, offset);
    offset += messageLengthVarint.length;
    fullMessage.set(messageBytes, offset);

    // Double SHA256 hash
    const hash1 = sha256.hash(fullMessage);
    const messageHash = sha256.hash(hash1);

    // Build compact signature for recovery (r || s)
    const compactSig = new Uint8Array(64);
    compactSig.set(r, 0);
    compactSig.set(s, 32);

    // Helper to verify if a public key matches the expected address
    const verifyPublicKey = (pubKey: Uint8Array): boolean => {
      if (!expectedAddress) return true; // No verification needed

      const pkh = hash160(pubKey);
      const prefix = expectedAddress.startsWith('bchtest:') ? 'bchtest' : 'bitcoincash';

      // Detect address type from expected address:
      // 'q' = p2pkh, 'z' = p2pkhWithTokens (token-aware), 'p' = p2sh, 'r' = p2shWithTokens
      const addrWithoutPrefix = expectedAddress.replace(/^(bitcoincash:|bchtest:)/, '');
      const firstChar = addrWithoutPrefix[0];
      let addressType: CashAddressType;

      if (firstChar === 'q') {
        addressType = CashAddressType.p2pkh;
      } else if (firstChar === 'z') {
        addressType = CashAddressType.p2pkhWithTokens;
      } else if (firstChar === 'p') {
        addressType = CashAddressType.p2sh;
      } else if (firstChar === 'r') {
        addressType = CashAddressType.p2shWithTokens;
      } else {
        // Default to p2pkh
        addressType = CashAddressType.p2pkh;
      }

      const result = encodeCashAddress({
        prefix,
        type: addressType,
        payload: pkh,
      });

      const derivedAddr = typeof result === 'string' ? result : result.address;
      const normalizedExpected = addrWithoutPrefix;
      const normalizedDerived = derivedAddr.replace(/^(bitcoincash:|bchtest:)/, '');

      return normalizedExpected === normalizedDerived;
    };

    // Try recovery with the header-indicated recovery ID first
    let recoveryId: number;
    if (header >= 27 && header <= 30) {
      recoveryId = header - 27;
    } else if (header >= 31 && header <= 34) {
      recoveryId = header - 31;
    } else {
      console.warn('[WC] Invalid signature header byte:', header);
      recoveryId = 0; // Try starting from 0
    }

    // Try the indicated recovery ID first
    const recoveredKey = secp256k1.recoverPublicKeyCompressed(
      compactSig,
      recoveryId as 0 | 1 | 2 | 3,
      messageHash
    );

    if (typeof recoveredKey !== 'string' && verifyPublicKey(recoveredKey)) {
      const pubKeyHex = binToHex(recoveredKey);
      console.log('[WC] Recovered public key (verified):', pubKeyHex);
      return pubKeyHex;
    }

    // If verification failed or recovery failed, try all 4 recovery IDs
    if (expectedAddress) {
      console.log('[WC] Trying all recovery IDs to find matching public key...');
      for (let tryId = 0; tryId < 4; tryId++) {
        if (tryId === recoveryId) continue; // Already tried

        const tryKey = secp256k1.recoverPublicKeyCompressed(
          compactSig,
          tryId as 0 | 1 | 2 | 3,
          messageHash
        );

        if (typeof tryKey !== 'string' && verifyPublicKey(tryKey)) {
          const pubKeyHex = binToHex(tryKey);
          console.log(`[WC] Found matching public key with recovery ID ${tryId}:`, pubKeyHex);
          return pubKeyHex;
        }
      }

      console.warn('[WC] Could not find public key matching expected address');
    }

    // Return the first recovered key if no verification was requested
    if (typeof recoveredKey !== 'string') {
      const pubKeyHex = binToHex(recoveredKey);
      console.log('[WC] Recovered public key (unverified):', pubKeyHex);
      return pubKeyHex;
    }

    console.warn('[WC] Public key recovery failed');
    return null;
  } catch (err) {
    console.error('[WC] Public key recovery error:', err);
    return null;
  }
}

/**
 * Encode a number as a Bitcoin varint
 */
function encodeVarint(n: number): Uint8Array {
  if (n < 0xfd) {
    return new Uint8Array([n]);
  } else if (n <= 0xffff) {
    const buf = new Uint8Array(3);
    buf[0] = 0xfd;
    buf[1] = n & 0xff;
    buf[2] = (n >> 8) & 0xff;
    return buf;
  } else {
    // For larger values (unlikely for messages)
    const buf = new Uint8Array(5);
    buf[0] = 0xfe;
    buf[1] = n & 0xff;
    buf[2] = (n >> 8) & 0xff;
    buf[3] = (n >> 16) & 0xff;
    buf[4] = (n >> 24) & 0xff;
    return buf;
  }
}

/**
 * Sign a message (for order signing)
 */
export async function signMessage(params: SignMessageParams): Promise<SignMessageResult> {
  if (!signClient || !currentSession) {
    throw new Error('Not connected');
  }

  console.log('[WC] Requesting message signature...');
  
  // Use the chain ID from the session
  const sessionChain = getSessionChainId(currentSession);

  const result = await signClient.request({
    topic: currentSession.topic,
    chainId: sessionChain,
    request: {
      method: 'bch_signMessage',
      params,
    },
  });

  console.log('[WC] Message signed, raw result:', JSON.stringify(result));
  
  // Handle different wallet response formats:
  // - Some wallets return { signature: string, publicKey: string }
  // - Cashonize returns just the signature string directly
  let signature: string;
  let publicKey: string;
  
  if (typeof result === 'string') {
    signature = result;
    publicKey = '';
  } else {
    const typedResult = result as SignMessageResult;
    signature = typedResult.signature;
    publicKey = typedResult.publicKey || '';
  }

  // Helper to verify a public key matches the expected address
  const verifyPublicKeyMatchesAddress = (pubKeyHex: string, address: string): boolean => {
    try {
      const pkh = hash160(hexToBin(pubKeyHex));
      const prefix = address.startsWith('bchtest:') ? 'bchtest' : 'bitcoincash';
      const addrWithoutPrefix = address.replace(/^(bitcoincash:|bchtest:)/, '');
      const firstChar = addrWithoutPrefix[0];

      // Detect address type from first character
      let addressType: CashAddressType;
      if (firstChar === 'q') {
        addressType = CashAddressType.p2pkh;
      } else if (firstChar === 'z') {
        addressType = CashAddressType.p2pkhWithTokens;
      } else if (firstChar === 'p') {
        addressType = CashAddressType.p2sh;
      } else if (firstChar === 'r') {
        addressType = CashAddressType.p2shWithTokens;
      } else {
        addressType = CashAddressType.p2pkh;
      }

      const result = encodeCashAddress({ prefix, type: addressType, payload: pkh });
      const derivedAddr = typeof result === 'string' ? result : result.address;
      const normalizedExpected = addrWithoutPrefix;
      const normalizedDerived = derivedAddr.replace(/^(bitcoincash:|bchtest:)/, '');

      return normalizedExpected === normalizedDerived;
    } catch {
      return false;
    }
  };

  // Verify public key matches the signing address (whether provided by wallet or recovered)
  let needsRecovery = !publicKey;

  if (publicKey && params.address) {
    const matches = verifyPublicKeyMatchesAddress(publicKey, params.address);
    if (!matches) {
      console.warn('[WC] Wallet-provided public key does NOT match signing address, will recover from signature');
      console.log('[WC]   Signing address:', params.address);
      needsRecovery = true;
    } else {
      console.log('[WC] Wallet-provided public key verified against signing address');
    }
  }

  // Recover public key from signature if needed
  if (needsRecovery && signature) {
    console.log('[WC] Recovering public key from signature...');
    const recovered = recoverPublicKeyFromSignature(params.message, signature, params.address);
    if (recovered) {
      publicKey = recovered;
      console.log('[WC] Recovered and verified public key:', publicKey.substring(0, 20) + '...');
    } else {
      console.error('[WC] Failed to recover public key matching the signing address');
    }
  }

  return { signature, publicKey };
}

/**
 * Sign a transaction (for settlement)
 */
export async function signTransaction(
  wcTransactionObj: WcTransactionObject
): Promise<SignedTxObject | undefined> {
  if (!signClient || !currentSession) {
    throw new Error('Not connected');
  }

  console.log('[WC] Requesting transaction signature...');
  
  // Use the chain ID from the session
  const sessionChain = getSessionChainId(currentSession);

  try {
    const result = await signClient.request({
      topic: currentSession.topic,
      chainId: sessionChain,
      request: {
        method: 'bch_signTransaction',
        // Use stringify to handle BigInt serialization
        params: JSON.parse(stringify(wcTransactionObj)),
      },
    });

    console.log('[WC] Transaction signed:', (result as SignedTxObject).signedTransactionHash);
    return result as SignedTxObject;
  } catch (error) {
    console.error('[WC] signTransaction failed:', error);
    return undefined;
  }
}

// =============================================================================
// Utility
// =============================================================================

/**
 * Format address for display (truncated)
 */
export function formatAddress(address: string, chars: number = 8): string {
  if (!address) return '';
  if (address.length <= chars * 2 + 3) return address;
  
  // Handle bchtest: prefix
  const prefix = address.includes(':') ? address.split(':')[0] + ':' : '';
  const addr = address.includes(':') ? address.split(':')[1] : address;
  
  return `${prefix}${addr.slice(0, chars)}...${addr.slice(-chars)}`;
}

/**
 * Get the sign client instance
 */
export function getSignClient(): SignClient | null {
  return signClient;
}
