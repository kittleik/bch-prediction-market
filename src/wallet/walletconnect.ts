/**
 * BCH Prediction Market - WalletConnect Client
 * 
 * Handles WalletConnect v2 connection for BCH wallets.
 * Uses the BCH-specific 'wc2-bch-bcr' protocol.
 */

import SignClient from '@walletconnect/sign-client';
import { stringify } from '@bitauth/libauth';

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
  if (typeof result === 'string') {
    return { signature: result, publicKey: '' };
  }
  
  return result as SignMessageResult;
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
