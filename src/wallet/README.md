# BCH Predict - Wallet Module

WalletConnect v2 integration for Bitcoin Cash wallets, enabling users to connect and sign transactions for the prediction market.

## Overview

This module provides:
- **WalletConnect client** - Connection to BCH wallets (Paytaca, Electron Cash)
- **React context** - State management for wallet connection
- **Order signing** - Sign orders off-chain via wallet
- **Transaction signing** - Sign settlement transactions

## Quick Start

### 1. Wrap your app with WalletProvider

```tsx
import { WalletProvider } from './src/wallet';

function App() {
  return (
    <WalletProvider>
      <YourApp />
    </WalletProvider>
  );
}
```

### 2. Use the wallet hook

```tsx
import { useWallet } from './src/wallet';

function ConnectButton() {
  const { isConnected, connect, disconnect, displayAddress } = useWallet();

  if (isConnected) {
    return (
      <div>
        <span>{displayAddress}</span>
        <button onClick={disconnect}>Disconnect</button>
      </div>
    );
  }

  return <button onClick={connect}>Connect Wallet</button>;
}
```

### 3. Sign orders

```tsx
import { useOrderSigning, submitOrder } from './src/wallet';
import { OrderSide, OrderTokenType } from './src/sdk/types';

function TradeForm() {
  const { createAndSignOrder, isSigningOrder } = useOrderSigning();

  const handleTrade = async () => {
    const signedOrder = await createAndSignOrder({
      marketId: 'market-123',
      tokenCategory: '0x...',
      tokenType: OrderTokenType.Yes,
      side: OrderSide.Buy,
      amount: 100n,
      price: 50n, // 50% implied probability
    });

    await submitOrder(signedOrder);
  };

  return (
    <button onClick={handleTrade} disabled={isSigningOrder}>
      {isSigningOrder ? 'Sign in wallet...' : 'Place Order'}
    </button>
  );
}
```

### 4. Sign settlement transactions

```tsx
import { useSettlement } from './src/wallet';

function SettleButton({ wcTransactionObj }) {
  const { settleMatch, isSettling } = useSettlement();

  const handleSettle = async () => {
    const result = await settleMatch(wcTransactionObj, 'Settle Trade');
    if (result) {
      console.log('Settled:', result.signedTransactionHash);
    }
  };

  return (
    <button onClick={handleSettle} disabled={isSettling}>
      {isSettling ? 'Signing...' : 'Settle Trade'}
    </button>
  );
}
```

### 5. Sign redemption transactions

After a market resolves, users can redeem winning tokens for MUSD by signing a transaction prepared by the coordinator:

```tsx
import { useWallet } from './src/wallet';

function RedeemButton({ marketId, tokenUtxo }) {
  const { tokenAddress, signTransaction } = useWallet();
  const [isRedeeming, setIsRedeeming] = useState(false);

  const handleRedeem = async () => {
    setIsRedeeming(true);
    try {
      // Step 1: Get prepared transaction from coordinator
      const response = await fetch(
        `http://localhost:3002/markets/${marketId}/prepare-redemption`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userAddress: tokenAddress,
            tokenUtxoTxid: tokenUtxo.txid,
            tokenUtxoVout: tokenUtxo.vout,
            amount: tokenUtxo.amount.toString(),
          }),
        }
      );
      const { wcTransactionObject, musdAmount } = await response.json();

      // Step 2: User signs in wallet
      const result = await signTransaction(wcTransactionObject);
      if (result) {
        console.log('Redeemed:', result.signedTransactionHash);
        console.log('MUSD received:', musdAmount);
      }
    } finally {
      setIsRedeeming(false);
    }
  };

  return (
    <button onClick={handleRedeem} disabled={isRedeeming}>
      {isRedeeming ? 'Sign in wallet...' : 'Redeem MUSD'}
    </button>
  );
}
```

## Configuration

Set environment variables:

```env
# WalletConnect Project ID (get from cloud.walletconnect.com)
VITE_WALLETCONNECT_PROJECT_ID=your-project-id

# Order book API URL
VITE_ORDERBOOK_API=http://localhost:3000
```

## Supported Wallets

| Wallet | Platform | Status |
|--------|----------|--------|
| [Cashonize](https://cashonize.com) | Web/Mobile | ✅ Supported |

> **Note:** Cashonize is currently the only supported wallet. Other BCH wallets with WalletConnect support (Paytaca, Electron Cash) have compatibility issues with the BCH WalletConnect spec.

## WalletConnect Methods

This module uses the BCH WalletConnect spec (`wc2-bch-bcr`):

| Method | Description |
|--------|-------------|
| `bch_getAddresses` | Get wallet addresses |
| `bch_signMessage` | Sign arbitrary message (for orders) |
| `bch_signTransaction` | Sign and optionally broadcast transaction |

## Architecture

```
src/wallet/
├── walletconnect.ts      # WalletConnect client setup
├── WalletContext.tsx     # React context for wallet state
├── useOrderSigning.ts    # Hook for signing orders
├── useSettlement.ts      # Hook for signing settlements
└── index.ts              # Module exports
```

## Network

By default, this module connects to **Chipnet** (testnet). To switch to mainnet, update the `DEFAULT_CHAIN` in `walletconnect.ts`:

```ts
export const DEFAULT_CHAIN = BCH_CHAINS.mainnet;
```

## Security Notes

- Private keys never leave the user's wallet
- Orders are signed off-chain, settled atomically on-chain
- QR codes expire after a short timeout
- Sessions can be disconnected at any time

