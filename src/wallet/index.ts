/**
 * BCH Prediction Market - Wallet Module
 * 
 * Exports wallet connection utilities and React context.
 */

export {
  WalletProvider,
  useWallet,
  type WalletState,
  type WcAddress,
  type SignMessageParams,
  type SignMessageResult,
  type SignedTxObject,
  type WcTransactionObject,
} from './WalletContext';

export {
  connect,
  disconnect,
  isConnected,
  getSession,
  getAddresses,
  signMessage,
  signTransaction,
  formatAddress,
  initWalletConnect,
  getSignClient,
  BCH_CHAINS,
  BCH_METHODS,
  BCH_EVENTS,
  DEFAULT_CHAIN,
} from './walletconnect';

export {
  useOrderSigning,
  submitOrder,
  type CreateOrderParams,
  type SignedOrder,
  type UseOrderSigningResult,
} from './useOrderSigning';

export {
  useSettlement,
  notifySettlementComplete,
  getPendingSettlements,
  type SettlementParams,
  type SettlementResult,
  type UseSettlementResult,
} from './useSettlement';

export {
  fetchBalance,
  getBlockHeight,
  checkConnection as checkElectrumConnection,
  getElectrumProvider,
  toTokenAddress,
  isTokenAddress,
  type BalanceResult,
  type Utxo,
} from './electrum';

export {
  useCovenantLocking,
  LOCK_STEP_LABELS,
  type CovenantLockParams,
  type CovenantLockResult,
  type CovenantLockingState,
  type ActiveOrderLockParams,
  type BuyOrderLockResult,
  type SellOrderLockResult,
  type AnyLockResult,
} from './useCovenantLocking';
