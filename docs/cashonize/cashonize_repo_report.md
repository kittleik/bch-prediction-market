# Cashonize Wallet -- Comprehensive Repository Report

> **Repository**: [cashonize/cashonize-wallet](https://github.com/cashonize/cashonize-wallet)
> **Version**: 0.6.0
> **Author**: Mathieu Geukens
> **License**: Open-source, non-custodial
> **Generated**: February 2026

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture Overview](#2-architecture-overview)
3. [Directory Structure](#3-directory-structure)
4. [State Management (Pinia Stores)](#4-state-management-pinia-stores)
5. [WalletConnect Integration (Deep Dive)](#5-walletconnect-integration-deep-dive)
6. [CashConnect Integration (Deep Dive)](#6-cashconnect-integration-deep-dive)
7. [Component Architecture](#7-component-architecture)
8. [Wallet Lifecycle](#8-wallet-lifecycle)
9. [Token System](#9-token-system)
10. [External Services & APIs](#10-external-services--apis)
11. [Build System & Configuration](#11-build-system--configuration)
12. [Testing](#12-testing)
13. [CI/CD](#13-cicd)
14. [Internationalization](#14-internationalization)
15. [Styling](#15-styling)

---

## 1. Project Overview

**Cashonize** is an easy-to-use, multi-platform Bitcoin Cash (BCH) wallet with full support for CashTokens (fungible tokens and NFTs), WalletConnect v2, and CashConnect. It is designed as a non-custodial wallet where users control their own keys.

### Supported Platforms

| Platform | Technology | Distribution |
|---|---|---|
| Web wallet | Quasar SPA | [cashonize.com](https://cashonize.com) |
| Desktop (Windows, Linux) | Electron | [GitHub Releases](https://github.com/cashonize/cashonize-wallet/releases) |
| Android | Capacitor APK | [GitHub Releases](https://github.com/cashonize/cashonize-wallet/releases) |
| Installable Web App (PWA) | Service Worker + Manifest | Browser "Add to Home Screen" on cashonize.com |

### Key Technologies

| Technology | Purpose | Version |
|---|---|---|
| **Vue 3** | UI framework | ^3.5.28 |
| **TypeScript** | Type-safe development | ^5.9.3 |
| **Quasar Framework** | Cross-platform UI toolkit | ^2.18.6 |
| **Pinia** | State management | ^3.0.4 |
| **mainnet-js** | BCH wallet operations | ^3.1.0 |
| **@bitauth/libauth** | Transaction signing, cryptography | ^3.1.0-next.8 |
| **@reown/walletkit** | WalletConnect v2 SDK | ^1.2.10 |
| **cashconnect** | CashConnect protocol | ^0.0.20 |
| **Zod** | Runtime schema validation | ^4.3.6 |
| **vue-i18n** | Internationalization | ^11.2.8 |
| **chota** | Lightweight CSS framework | ^0.9.2 |

### Key Features

- Send and receive BCH and CashTokens (fungible tokens + NFTs)
- Connect to dApps via WalletConnect v2 and CashConnect
- Multi-wallet support (single-address and HD wallets)
- Token management: favorite, hide, batch transfer NFTs
- Token creation (fungible tokens, minting NFTs, BCMR metadata)
- UTXO management and consolidation
- Backup status tracking with visual indicators
- Streamlined onboarding for new users
- BIP21 URI handling and deep linking
- Private key sweeping
- Exchange rate display (BitPay, CoinGecko, Coinbase)
- Cauldron DEX price integration for fungible tokens
- Dark mode with system preference detection
- QR code scanning (web and native camera)
- 3 language translations (English, Spanish, French)

---

## 2. Architecture Overview

Cashonize is a **single-page application** that uses a view-based navigation system rather than traditional route-based navigation. The entire wallet UI is rendered within a single Vue Router route (`/`), and view switching is managed by a numeric `displayView` state variable in the main Pinia store.

### High-Level Architecture

```mermaid
graph TD
    AppVue["App.vue (Root)"] --> RouterView["RouterView"]
    RouterView --> WalletPage["WalletPage.vue (Main Container)"]
    
    WalletPage --> Header["Header + Navigation Tabs"]
    WalletPage --> DynamicView["Dynamic Component (KeepAlive)"]
    WalletPage --> SettingsView["settingsMenu.vue (no KeepAlive)"]
    
    DynamicView --> Onboarding["walletOnboarding (View 0)"]
    DynamicView --> BchWallet["bchWallet (View 1)"]
    DynamicView --> MyTokens["myTokens (View 2)"]
    DynamicView --> TxHistory["txHistory (View 3)"]
    DynamicView --> ConnectDapp["connectDapp (View 4)"]
    DynamicView --> CreateTokens["createTokens (View 6)"]
    DynamicView --> UtxoMgmt["utxoManagement (View 7)"]
    DynamicView --> SweepKey["sweepPrivateKey (View 8)"]
    DynamicView --> AddWallet["addWallet (View 9)"]
    DynamicView --> HdAddresses["hdAddresses (View 10)"]

    subgraph stores [Pinia Stores]
        MainStore["store.ts (Main)"]
        SettingsStore["settingsStore.ts"]
        WCStore["walletconnectStore.ts"]
        CCStore["cashconnectStore.ts"]
    end

    WalletPage -.-> MainStore
    MainStore --> WCStore
    MainStore --> CCStore
    MainStore -.-> SettingsStore
```

### Key Design Patterns

1. **View-based navigation**: Views are identified by numeric IDs (0-10). The `store.displayView` reactive variable determines which component renders. A `viewStack` array provides browser-like back-button support via `history.pushState`.

2. **KeepAlive wrapping**: All views except Settings are wrapped in Vue's `<KeepAlive>` to preserve component state across view switches. Settings is excluded so it re-renders fresh each time.

3. **Store-driven state**: All global state lives in Pinia stores. Components are largely presentational, reading from and dispatching actions to stores.

4. **Wrapper store pattern**: The `walletconnectStore` and `cashconnectStore` are factory functions that accept a `Ref<WalletType>` parameter. This ensures WC/CC cannot exist without a valid wallet reference and keeps the wallet reactive across switches.

5. **Props-based deep linking**: Deep link URIs (from URL params or Capacitor `appUrlOpen` events) flow as props through `WalletPage` down to child components like `connectDapp`, `bchWallet`, and `sweepPrivateKey`.

6. **Fire-and-forget promises**: Non-critical async operations (history updates, price fetches, analytics) are launched without `await` to keep the UI responsive. The pattern `void someAsyncFn()` is used throughout.

---

## 3. Directory Structure

```
cashonize-wallet/
├── .github/
│   └── workflows/
│       ├── ci.yml                    # CI: lint, type-check, test
│       └── release.yml               # Cross-platform Electron builds on version tags
├── .vscode/
│   ├── extensions.json               # Recommended VS Code extensions
│   └── settings.json                 # Editor settings
├── public/
│   ├── emoji-icons/                  # SVG emoji replacements (5 files)
│   ├── icons/                        # App icons (various sizes)
│   ├── images/                       # UI images, logos, icons (30+ files)
│   ├── favicon.ico
│   └── manifest.json                 # PWA manifest
├── src/
│   ├── App.vue                       # Root component (Suspense + RouterView)
│   ├── boot/
│   │   ├── deepLinking.ts            # Capacitor deep link handler
│   │   ├── i18n.ts                   # Vue I18n initialization
│   │   └── qrCodeComponent.ts        # Registers <qr-code> web component
│   ├── components/
│   │   ├── bchWallet.vue             # Main BCH send/receive view
│   │   ├── connectDapp.vue           # DApp connection (WC + CC)
│   │   ├── myTokens.vue              # Token list with filtering
│   │   ├── settingsMenu.vue          # Comprehensive settings UI
│   │   ├── walletOnboarding.vue      # First-time onboarding flow
│   │   ├── cashconnect/              # CashConnect UI components (5 files)
│   │   ├── general/                  # Shared components (5 files)
│   │   ├── history/                  # Transaction history (2 files)
│   │   ├── qr/                       # QR scanner components (2 files)
│   │   ├── settings/                 # Settings sub-views (6 files)
│   │   ├── tokenItems/               # Token display components (4 files)
│   │   └── walletconnect/            # WalletConnect UI components (8 files)
│   ├── css/
│   │   ├── app.css                   # Main application styles (504 lines)
│   │   └── base.css                  # CSS reset and variables (70 lines)
│   ├── i18n/
│   │   ├── index.ts                  # Translation module exports
│   │   └── locales/
│   │       ├── en.json               # English (866+ keys)
│   │       ├── es.json               # Spanish
│   │       └── fr.json               # French
│   ├── interfaces/
│   │   └── interfaces.ts             # TypeScript type definitions
│   ├── pages/
│   │   ├── WalletPage.vue            # Main page container
│   │   └── ErrorNotFound.vue         # 404 page
│   ├── router/
│   │   ├── index.ts                  # Vue Router setup
│   │   └── routes.ts                 # Route definitions (single route)
│   ├── stores/
│   │   ├── index.ts                  # Pinia instance creation
│   │   ├── constants.ts              # Shared constants
│   │   ├── store.ts                  # Main wallet store (772 lines)
│   │   ├── settingsStore.ts          # User settings store (448 lines)
│   │   ├── walletconnectStore.ts     # WalletConnect store (597 lines)
│   │   ├── cashconnectStore.ts       # CashConnect store (353 lines)
│   │   └── storeUtils.ts            # Token metadata utilities (145 lines)
│   └── utils/
│       ├── bip21.ts                  # BIP21 URI parsing
│       ├── blockieIcon.ts            # Blockie icon generation
│       ├── cacheUtils.ts             # IndexedDB/localStorage caching
│       ├── cauldronApi.ts            # Cauldron DEX price API
│       ├── dbUtils.ts                # Wallet database operations
│       ├── errorHandling.ts          # Error display utilities
│       ├── utils.ts                  # General utilities
│       ├── walletUtils.ts            # Wallet creation/import
│       ├── wcSigning.ts              # WalletConnect transaction signing
│       └── zodValidation.ts          # Zod validation schemas
├── src-capacitor/
│   ├── android/                      # Android project files
│   ├── capacitor.config.json         # Capacitor config (appId: com.cashonize.wallet)
│   └── package.json                  # Capacitor dependencies
├── src-electron/
│   ├── electron-main.ts              # Electron main process
│   ├── electron-preload.ts           # Electron preload script
│   ├── electron-env.d.ts             # Electron type declarations
│   └── icons/                        # Electron app icons
├── test/
│   ├── setup.ts                      # Test setup (browser global mocks)
│   ├── fixtures/
│   │   └── wcFixtures.ts             # WalletConnect test fixtures
│   ├── mocks/
│   │   ├── store.mocks.ts            # Store test mocks
│   │   └── walletUtils.mocks.ts      # Wallet utils test mocks
│   ├── bip21.test.ts                 # BIP21 URI parsing tests
│   ├── store.navigation.test.ts      # View navigation tests
│   ├── store.switchWallet.test.ts    # Wallet switching tests
│   ├── utils.test.ts                 # Utility function tests
│   ├── walletUtils.test.ts           # Wallet creation/import tests (912 lines)
│   └── wcSigning.test.ts             # WC transaction signing tests
├── CLAUDE.md                         # AI assistant context file
├── development.md                    # Developer setup instructions
├── eslint.config.ts                  # ESLint configuration
├── index.html                        # HTML entry point (Quasar template)
├── package.json                      # Dependencies and scripts
├── postcss.config.js                 # PostCSS/Autoprefixer config
├── quasar.config.ts                  # Quasar Framework configuration
├── tsconfig.json                     # TypeScript configuration
├── vitest.config.ts                  # Vitest test configuration
└── yarn.lock                         # Dependency lock file
```

---

## 4. State Management (Pinia Stores)

The application uses four Pinia stores plus a utility module. The stores follow a clear separation of concerns.

### Store Dependency Graph

```mermaid
graph TD
    MainStore["store.ts (Main Store)"]
    SettingsStore["settingsStore.ts"]
    WCStore["walletconnectStore.ts"]
    CCStore["cashconnectStore.ts"]
    StoreUtils["storeUtils.ts"]
    Constants["constants.ts"]

    MainStore -->|"reads config"| SettingsStore
    MainStore -->|"creates with wallet ref"| WCStore
    MainStore -->|"creates with wallet ref"| CCStore
    MainStore -->|"uses"| StoreUtils
    WCStore -->|"reads wallet type, auto-approve"| SettingsStore
    CCStore -->|"reads currency"| SettingsStore
    WCStore -->|"uses"| Constants
    CCStore -->|"uses"| Constants
    MainStore -->|"uses"| Constants
```

### 4.1 Main Store (`src/stores/store.ts` -- 772 lines)

The central store managing wallet state, view navigation, token data, and blockchain subscriptions.

#### Key State

| State Variable | Type | Purpose |
|---|---|---|
| `displayView` | `Ref<number \| undefined>` | Current view ID (0-10, undefined = onboarding) |
| `viewStack` | `Reactive<number[]>` | Navigation history stack for back-button |
| `activeWalletName` | `Ref<string>` | Current wallet name (persisted to localStorage) |
| `availableWallets` | `Ref<WalletInfo[]>` | All wallets across networks |
| `_wallet` | `Ref<WalletType \| null>` | Internal mutable wallet reference |
| `wallet` | `Computed<WalletType>` | Non-null computed accessor (throws if null) |
| `balance` | `Ref<bigint \| undefined>` | BCH balance in satoshis |
| `maxAmountToSend` | `Ref<bigint \| undefined>` | Max sendable amount (accounts for fees) |
| `walletUtxos` | `Ref<Utxo[] \| undefined>` | All wallet UTXOs |
| `tokenList` | `Ref<TokenList \| null>` | Parsed token data from UTXOs |
| `filteredTokenList` | `Computed<TokenList \| null>` | Token list filtered by display settings |
| `bcmrRegistries` | `Ref<Record<string, BcmrTokenMetadata> \| undefined>` | Cached BCMR token metadata |
| `cauldronPrices` | `Ref<Record<string, CauldronPriceData> \| null>` | Cauldron DEX prices for FTs |
| `walletHistory` | `Ref<WalletHistoryReturnType \| undefined>` | Transaction history |
| `network` | `Computed<'mainnet' \| 'chipnet'>` | Current network derived from wallet |
| `isWcInitialized` | `Ref<boolean>` | WalletConnect initialization flag |
| `isCcInitialized` | `Ref<boolean>` | CashConnect initialization flag |
| `isWcAndCcInitialized` | `Computed<boolean>` | Both WC and CC initialized |

#### Key Actions

- **`setWallet(newWallet)`**: Sets the internal wallet reference and configures the Electrum network provider based on the wallet's network. Stops any previous wallet.
- **`initializeWallet()`**: Full initialization sequence (see [Section 8: Wallet Lifecycle](#8-wallet-lifecycle)).
- **`changeView(newView)`**: Pushes a view onto the navigation stack with browser history integration. Implements move-to-front deduplication.
- **`switchWallet(walletName)`**: Loads a different wallet, handling network fallback if the wallet doesn't exist on the current network.
- **`changeNetwork(newNetwork)`**: Switches between mainnet and chipnet, resetting all state and reinitializing.
- **`updateWalletUtxos()`**: Refetches UTXOs and rebuilds the token list.
- **`fetchTokenMetadata(tokenList, fetchNftInfo)`**: Fetches BCMR metadata from the indexer.
- **`toggleFavorite(tokenId)` / `toggleHidden(tokenId)`**: Manages token display preferences with mutual exclusivity.

#### Subscriptions

The store sets up three Electrum WebSocket subscriptions:

1. **`watchBalance`**: Fires on BCH balance changes. Shows notification for received BCH, refetches UTXOs and history.
2. **`watchTokenTransactions`**: Fires on token transactions. Detects new tokens, fetches metadata, updates token list.
3. **`watchBlocks`**: Updates `currentBlockHeight` on new blocks.

### 4.2 Settings Store (`src/stores/settingsStore.ts` -- 448 lines)

Manages all user preferences, persisted to `localStorage`.

#### Key State Categories

**Display Settings**: `locale`, `currency`, `bchUnit`, `darkMode`, `dateFormat`, `qrAnimation`

**Network Configuration**: `electrumServerMainnet`, `electrumServerChipnet`, `explorerMainnet`, `explorerChipnet`, `chaingraph`, `ipfsGateway`

**Token Display**: `tokenDisplayFilter` ('all' | 'default' | 'favoritesOnly' | 'hiddenOnly'), `featuredTokens`, `hiddenTokens`, `showTokenVisibilityToggle`

**Feature Flags**: `tokenBurn`, `showCauldronSwap`, `showCauldronFTValue`, `mintNfts`, `authchains`, `disableTokenIcons`

**Per-Wallet Metadata**: `walletBackupStatus` (Record of 'verified' | 'imported' | 'none'), `walletMetadata` (creation date, wallet type)

#### Auto-Approve System

The settings store manages WalletConnect auto-approval state per session topic:

```typescript
interface ForeverAutoApproveSessionReq { mode: "forever" }
interface TimeAutoApproveSessionReq { mode: "time", timestamp: number | null }
interface CountAutoApproveSessionReq { mode: "count", requests: number | null }
```

Key functions: `getAutoApproveState(topic)`, `setAutoApproveState(topic, state)`, `isAutoApproveValid(topic)`, `decrementAutoApproveRequest(topic)`, `clearAutoApproveState(topic)`.

#### Exchange Rate Providers

Supports four providers, each with Zod-validated responses:

| Provider | API Endpoint |
|---|---|
| Default | mainnet-js built-in |
| BitPay | `https://bitpay.com/rates/BCH` |
| CoinGecko | `https://api.coingecko.com/api/v3/simple/price` |
| Coinbase | `https://api.coinbase.com/v2/exchange-rates` |

### 4.3 WalletConnect Store (`src/stores/walletconnectStore.ts` -- 597 lines)

See [Section 5: WalletConnect Integration](#5-walletconnect-integration-deep-dive) for a complete deep dive.

### 4.4 CashConnect Store (`src/stores/cashconnectStore.ts` -- 353 lines)

See [Section 6: CashConnect Integration](#6-cashconnect-integration-deep-dive) for a complete deep dive.

### 4.5 Store Utils (`src/stores/storeUtils.ts` -- 145 lines)

Utility functions extracted from the main store:

- **`tokenListFromUtxos(walletUtxos)`**: Converts raw UTXOs into a structured `TokenList` (grouping fungible tokens by category and NFTs by category).
- **`fetchTokenMetadata(tokenList, fetchNftInfo, bcmrIndexer, existingRegistries)`**: Fetches BCMR metadata from the Paytaca indexer for tokens not already cached.
- **`fetchNftMetadata(category, commitment, bcmrIndexer, existingRegistries)`**: Fetches metadata for a specific NFT commitment.
- **`updateTokenListWithAuthUtxos(tokenList, chaingraphUrl, tokenUtxos)`**: Queries ChainGraph for auth head transaction IDs and marks auth UTXOs in the token list.

### 4.6 Constants (`src/stores/constants.ts` -- 17 lines)

Shared constants extracted to avoid circular dependencies:

```typescript
export const defaultWalletName = 'mywallet';
export const walletConnectProjectId = '3fd234b8e2cd0e1da4bc08a0011bbf64';
export const walletConnectMetadata = {
  name: 'Cashonize',
  description: 'Cashonize Bitcoin Cash Wallet',
  url: 'https://cashonize.com',
  icons: ['https://cashonize.com/icons/favicon-128x128.png'],
};
```

---

## 5. WalletConnect Integration (Deep Dive)

This section provides a comprehensive reference for the WalletConnect v2 integration, covering every stage from initialization to transaction signing.

### 5.1 Dependencies

| Package | Version | Purpose |
|---|---|---|
| `@reown/walletkit` | ^1.2.10 | WalletConnect v2 Wallet SDK (formerly WalletConnect WalletKit) |
| `@walletconnect/core` | ^2.23.3 | WalletConnect Core protocol |
| `@bch-wc2/interfaces` | ^0.0.16 | TypeScript interfaces for BCH WC2 methods |
| `@walletconnect/utils` | (transitive) | SDK error utilities (`getSdkError`) |
| `@walletconnect/types` | (transitive) | Session type definitions |

### 5.2 Store Architecture

The WalletConnect store uses a **wrapper factory pattern**:

```typescript
export const useWalletconnectStore = (wallet: Ref<WalletType>) => {
  const store = defineStore("walletconnectStore", () => {
    // ... store definition using the wallet ref
  })();
  return store;
};
```

This ensures:
- WC cannot exist without a valid wallet reference
- The wallet ref remains reactive across wallet switches
- Multiple handler registrations are prevented via the `isIninialized` guard

#### State Variables

| Variable | Type | Purpose |
|---|---|---|
| `activeSessions` | `Ref<Record<string, SessionTypes.Struct> \| undefined>` | Map of active WC sessions by topic |
| `web3wallet` | `Ref<IWalletKit \| undefined>` | The WalletKit instance |
| `isIninialized` | `Ref<boolean>` | Prevents double initialization |
| `pendingRequests` | `Ref<Map<number, PendingRequest>>` | Tracks open request dialogs for cancellation |

### 5.3 Initialization Flow

```mermaid
sequenceDiagram
    participant MS as Main Store
    participant WCS as WalletConnect Store
    participant WK as WalletKit
    participant Relay as WC Cloud Relay

    MS->>WCS: initweb3wallet()
    Note over WCS: Guard: if isIninialized, return early
    WCS->>WK: new Core({ projectId })
    WCS->>WK: WalletKit.init({ core, metadata })
    WK->>Relay: Connect to relay server
    WCS->>WK: on('session_proposal', handler)
    WCS->>WK: on('session_request', handler)
    WCS->>WK: on('session_delete', handler)
    WCS->>WCS: web3wallet = newweb3wallet
    WCS->>WK: getActiveSessions()
    WCS->>WCS: activeSessions = sessions
    WCS->>WCS: isIninialized = true
    WCS-->>MS: Initialization complete
```

The initialization in `initweb3wallet()` (line 84 of `walletconnectStore.ts`):

1. Guards against double initialization
2. Creates a `Core` instance with the project ID
3. Initializes `WalletKit` with core and metadata
4. Registers three event listeners:
   - `session_proposal` -- handles new dApp connection requests
   - `session_request` -- handles RPC method calls from dApps
   - `session_delete` -- handles dApp-initiated disconnections
5. Stores the WalletKit instance and loads existing active sessions

### 5.4 Pairing Flow

Pairing is initiated from the `connectDapp.vue` component:

1. User enters or scans a `wc:` URI
2. The URI is validated against the pattern: `wc:{topic}@{version}?{params}`
3. `web3wallet.core.pairing.pair({ uri })` is called
4. The relay server brokers the connection
5. A `session_proposal` event fires, triggering the approval flow

### 5.5 Session Proposal Flow

```mermaid
sequenceDiagram
    participant DApp
    participant Relay as WC Relay
    participant WCS as WC Store
    participant UI as Dialog UI
    participant User

    DApp->>Relay: Session Proposal
    Relay->>WCS: session_proposal event
    WCS->>WCS: Extract namespaces (required + optional)
    
    alt No BCH namespace
        WCS->>User: Notify "Unsupported blockchain"
    else Network mismatch
        WCS->>User: Dialog "Switch to {network}"
    else HD Wallet
        WCS->>UI: Show WC2AddressSelectDialog
        UI->>User: Select address for session
        User->>UI: Select address + Approve
        UI->>WCS: selectedAddresses
        WCS->>WCS: approveSession(proposal, network, addresses)
    else Single-Address Wallet
        WCS->>UI: Show WC2SessionRequestDialog
        UI->>User: Show dApp metadata
        User->>UI: Approve
        UI->>WCS: Approve
        WCS->>WCS: approveSession(proposal, network)
    end
    
    WCS->>Relay: approveSession({ id, namespaces })
    WCS->>WCS: Update activeSessions
```

**Network validation** (line 136-147): The store extracts the chain from the dApp's namespace (`bch:bitcoincash` for mainnet, `bch:bchtest` for chipnet) and compares it to the wallet's current network. A mismatch shows an error dialog.

**HD wallet handling** (line 152-171): For HD wallets, a `WC2AddressSelectDialog` is shown allowing the user to select which address to expose to the dApp. This address is then used for all signing operations in that session.

**Namespace configuration** (line 195-225): The approved session includes:
- **Methods**: `bch_getAddresses`, `bch_signTransaction`, `bch_signMessage`, `bch_cancelPendingRequests`
- **Chains**: `bch:bitcoincash` (mainnet) or `bch:bchtest` (chipnet)
- **Events**: `addressesChanged`
- **Accounts**: `bch:{address}` for each connected address

### 5.6 Request Handling

When a dApp sends an RPC request, the `session_request` event fires and routes to `wcRequest()`:

```mermaid
flowchart TD
    Event["session_request event"] --> GetAddr["Resolve session address"]
    GetAddr --> Route{"Method?"}
    
    Route -->|"bch_getAddresses / bch_getAccounts"| ReturnAddrs["Return connected addresses"]
    Route -->|"bch_signMessage / personal_sign"| ValidateMsg["Validate with WcMessageObjSchema"]
    Route -->|"bch_signTransaction"| ValidateTx["Validate with EncodedWcTransactionObjSchema"]
    Route -->|"bch_cancelPendingRequests"| CancelReqs["Cancel pending dialogs"]
    Route -->|"unknown"| ErrorResp["Return error: Unsupported method"]
    
    ValidateMsg -->|"Invalid"| MsgError["Return error to dApp"]
    ValidateMsg -->|"Valid"| ShowMsgDialog["Show WCSignMessageRequest dialog"]
    ShowMsgDialog -->|"Approve"| SignMsg["Sign message"]
    ShowMsgDialog -->|"Cancel"| RejectMsg["Reject request"]
    
    ValidateTx -->|"Invalid"| TxError["Return error to dApp"]
    ValidateTx -->|"Valid"| CheckAutoApprove{"Auto-approve valid?"}
    CheckAutoApprove -->|"Yes"| AutoSign["Sign immediately"]
    CheckAutoApprove -->|"No"| ShowTxDialog["Show WC2TransactionRequest dialog"]
    ShowTxDialog -->|"Approve"| SignTx["Sign transaction"]
    ShowTxDialog -->|"Cancel"| RejectTx["Reject request"]
```

#### Supported Methods

| Method | Description | Auto-approvable |
|---|---|---|
| `bch_getAddresses` / `bch_getAccounts` | Returns the address(es) connected to the session | N/A (always returns) |
| `bch_signTransaction` | Signs a BCH transaction (with optional broadcast) | Yes |
| `bch_signMessage` / `personal_sign` | Signs a text message | No |
| `bch_cancelPendingRequests` | Cancels all pending request dialogs for the session | N/A |

### 5.7 Transaction Signing

Transaction signing is the most complex operation. It involves validation, key resolution, libauth compilation, and optional broadcasting.

#### Validation

All incoming transaction requests are validated against the `EncodedWcTransactionObjSchema` Zod schema (defined in `src/utils/zodValidation.ts`):

```typescript
export const EncodedWcTransactionObjSchema = z.object({
  transaction: z.union([hexEncodedStringSchema, simpleTransactionCommonSchema]),
  sourceOutputs: z.array(simpleSourceOutputSchema),
  broadcast: z.optional(z.boolean()),
  userPrompt: z.optional(z.string()),
});
```

The `transaction` field can be either:
- A hex-encoded transaction string
- A decoded transaction object (with inputs, outputs, locktime, version)

Source outputs use stringified BigInt (`<bigint: 123n>`) and Uint8Array (`<Uint8Array: 0xdeadbeef>`) formats, which are parsed by custom Zod transformers.

#### Signing Process (`src/utils/wcSigning.ts`)

```mermaid
sequenceDiagram
    participant WCS as WC Store
    participant Sign as wcSigning.ts
    participant LA as libauth

    WCS->>WCS: Parse extended JSON (BigInt/Uint8Array)
    WCS->>WCS: getSessionSigningInfo(topic)
    Note over WCS: Resolves privateKey, pubkeyCompressed, publicKeyHash
    WCS->>Sign: createSignedWcTransaction(txObj, signingInfo, lockingBytecode)
    
    Sign->>LA: importWalletTemplate(P2PKH)
    Sign->>LA: decodeTransaction (if hex string)
    Sign->>LA: walletTemplateToCompilerBch(template)
    
    loop For each input
        alt Contract input (has artifact.contractName)
            Sign->>Sign: Replace signature placeholder
            Sign->>LA: generateSigningSerializationBch()
            Sign->>LA: hash256(preimage)
            Sign->>LA: secp256k1.signMessageHashSchnorr()
            Sign->>Sign: Replace pubkey placeholder
        else Standard P2PKH input (matching locking bytecode)
            Sign->>Sign: Set unlockingBytecode compiler directive
        end
    end
    
    Sign->>LA: generateTransaction(template)
    Sign->>LA: encodeTransaction(generated)
    Sign-->>WCS: encodedTransaction (Uint8Array)
    
    WCS->>WCS: Compute transaction hash (double SHA-256)
    
    alt broadcast = true
        WCS->>WCS: wallet.submitTransaction()
        WCS->>WCS: Show success dialog with txid
    end
    
    WCS->>WCS: Respond to dApp with signedTransaction + hash
```

The signing logic in `createSignedWcTransaction()` handles two types of inputs:

1. **Contract inputs** (identified by `contract.artifact.contractName`): The function replaces signature and public key placeholders in the existing unlocking bytecode. It computes Schnorr signatures using the contract's redeem script as covered bytecode.

2. **Standard P2PKH inputs** (matching the wallet's locking bytecode): The function sets a compiler directive that libauth uses to generate the standard P2PKH unlocking bytecode.

#### HD Wallet Signing

For HD wallets, the signing key is resolved per-session:

```typescript
function getSessionSigningInfo(topic: string) {
  const isHD = settingsStore.getWalletType(activeWalletName) === 'hd';
  if (isHD) {
    const sessionAddress = getSessionAddress(topic);
    const hdWallet = wallet.value as HDWallet | TestNetHDWallet;
    const cacheEntry = hdWallet.walletCache.get(sessionAddress);
    return {
      privateKey: cacheEntry.privateKey,
      pubkeyCompressed: secp256k1.compressPublicKey(cacheEntry.publicKey),
      publicKeyHash: cacheEntry.publicKeyHash,
    };
  }
  // Single-address wallet: use wallet's key directly
  return {
    privateKey: wallet.privateKey,
    pubkeyCompressed: wallet.publicKeyCompressed,
    publicKeyHash: wallet.publicKeyHash,
  };
}
```

### 5.8 Message Signing

Message signing is simpler than transaction signing:

1. Validate the request against `WcMessageObjSchema`
2. Resolve the signing key (HD: from session address cache, single: from wallet)
3. Call `wallet.sign(message, signingKey)` -- mainnet-js handles the actual signing
4. Return `signedMessage.signature` to the dApp

### 5.9 Auto-Approval System

The auto-approval system allows users to skip the manual approval dialog for `bch_signTransaction` requests. It is configured per-session via the `WC2SessionSettingsDialog` component.

**Three modes**:

| Mode | Description | Expiry |
|---|---|---|
| `forever` | Always auto-approve | Never (until manually disabled or session deleted) |
| `time` | Auto-approve until a timestamp | When `Date.now() >= timestamp` |
| `count` | Auto-approve for N requests | When remaining count reaches 0 |

The state is persisted to `localStorage` under the key `auto-approve` as a JSON object keyed by session topic.

**Flow**: When a `bch_signTransaction` request arrives, the store checks `settingsStore.isAutoApproveValid(topic)`. If valid, the transaction is signed immediately without showing a dialog. For count-based mode, the counter is decremented after each auto-approved request.

### 5.10 Cancel Request Polling

DApps can cancel pending requests by sending a `bch_cancelPendingRequests` method call. However, because WalletConnect queues requests, a cancel request may arrive while a signing dialog is already open.

To handle this, the store implements a **polling mechanism**:

1. When a signing dialog opens, the request is added to `pendingRequests` and `startCancelPolling()` is called
2. Polling runs every 500ms, checking `web3wallet.getPendingSessionRequests()` for queued cancel requests
3. When a cancel request is found, all pending dialogs for that topic are hidden and error responses are sent
4. Polling stops automatically when no pending requests remain

### 5.11 Session Deletion

Sessions can be deleted by:
- **User**: Clicking the delete button on `WC2ActiveSession`, which calls `deleteSession(sessionId)` -- this disconnects via `web3wallet.disconnectSession()` and clears auto-approve state
- **DApp**: The `session_delete` event fires, and the store updates `activeSessions` and clears auto-approve state
- **Network change**: The main store's `resetWalletState()` triggers network change callbacks that disconnect all sessions

### 5.12 Error Handling

| Error Type | Handling |
|---|---|
| Invalid transaction schema | Zod validation error returned to dApp + user notification |
| Invalid message schema | Zod validation error returned to dApp + user notification |
| Network mismatch | Dialog prompting user to switch networks |
| Unsupported blockchain | Notification with chain names |
| Transaction broadcast failure | Error returned to dApp + user notification |
| HD wallet key not found | Error thrown with descriptive message |
| Session approval failure | Notification + console error |

---

## 6. CashConnect Integration (Deep Dive)

CashConnect is an alternative dApp connection protocol for Bitcoin Cash that uses wallet templates for transaction building.

### 6.1 Dependencies

| Package | Version | Purpose |
|---|---|---|
| `cashconnect` | ^0.0.20 | CashConnect protocol library |

**Important limitation**: CashConnect only works with **single-address wallets**. HD wallets are not supported because CashConnect requires direct access to the wallet's private key.

### 6.2 Store Architecture

Like the WalletConnect store, CashConnect uses a wrapper factory:

```typescript
export const useCashconnectStore = (wallet: Ref<WalletType>) => {
  const store = defineStore("cashconnectStore", () => {
    // ...
  })();
  return store;
};
```

The `CashConnectWallet` instance is created with:
- The wallet's private key
- The WalletConnect project ID (shared with WC)
- Wallet metadata (shared with WC)
- Event callbacks (session lifecycle, RPC requests, errors)
- CashRPC callbacks (network and wallet data providers)

### 6.3 Initialization Flow

```mermaid
sequenceDiagram
    participant MS as Main Store
    participant CCS as CashConnect Store
    participant CCW as CashConnectWallet

    MS->>MS: Check wallet type
    alt HD Wallet or no private key
        MS->>MS: isCcInitialized = true (skip CC)
    else Single-address wallet
        MS->>CCS: start()
        Note over CCS: Guard: if isStarted, return early
        CCS->>CCW: cashConnectWallet.start()
        CCW-->>CCS: Started
        CCS->>CCS: isStarted = true
        CCS-->>MS: Ready
        MS->>MS: Register network change callback
        MS->>MS: Set up balance watcher for CC state updates
    end
```

### 6.4 Session Proposal Flow

```mermaid
sequenceDiagram
    participant DApp
    participant CCS as CC Store
    participant UI as CCSessionProposalDialog
    participant User

    DApp->>CCS: onSessionProposal(proposal)
    CCS->>CCS: Validate network (currentChain vs targetChain)
    
    alt Network mismatch
        CCS->>CCS: throw Error("Please switch to {network}")
    else Network matches
        CCS->>UI: Show CCSessionProposalDialog
        Note over UI: Shows: template, allowed tokens, methods, events
        User->>UI: Approve
        UI->>CCS: resolve({ autoApprove: [...] })
        CCS->>User: Notify "Session approved"
    end
```

The session proposal dialog (`CCSessionProposalDialog.vue`) shows:
- DApp metadata (name, icon, URL)
- Wallet template name (with a "View" button to inspect the full template JSON)
- List of allowed tokens (with icons fetched from BCMR)
- List of methods and events

### 6.5 RPC Request Handling

CashConnect has a two-tier request handling system:

**Auto-approved methods** (handled silently):
- `wc_authRequest` -- Authentication
- `bch_getTokens_V0` -- Token balance queries
- `bch_getBalance_V0` -- BCH balance queries
- `bch_getChangeLockingBytecode_V0` -- Change address queries

**Manual approval required**:
- `bch_signTransaction_V0` -- Transaction signing (shows `CCSignTransactionDialog`)

### 6.6 Network and Wallet Callbacks

CashConnect requires the wallet to provide data through callbacks:

#### `getSourceOutput(outpointTransactionHash, outpointIndex)`

Fetches a specific transaction output from the Electrum server. Converts the Electrum response format to libauth's `Output` type, including token data if present.

#### `getUnspents()`

Returns all wallet UTXOs in CashConnect's `Unspent` format. Each UTXO includes:
- Outpoint reference (transaction hash + index)
- Locking bytecode
- Unlocking bytecode template (P2PKH with private key)
- Token data (if present)

#### `getChangeTemplate()`

Returns a P2PKH template with the wallet's private key for constructing change outputs.

### 6.7 Balance Change Notifications

The main store sets up a `watchBalance` subscription specifically for CashConnect:

```typescript
wallet.value.watchBalance(() => {
  const chainIdFormatted = wallet.value.network === NetworkType.Mainnet
    ? 'bch:bitcoincash' : 'bch:bchtest';
  cashconnectWallet.walletStateHasChanged(chainIdFormatted);
});
```

This notifies CashConnect whenever the wallet's balance changes, allowing it to provide fresh UTXO data to connected dApps.

### 6.8 Error Handling

CashConnect errors are displayed via the `CCErrorDialog` component, which shows:
- Error message
- Stack trace (if available)
- An "OK" button to dismiss

---

## 7. Component Architecture

### 7.1 View System

Views are identified by numeric IDs and rendered dynamically in `WalletPage.vue`:

| View ID | Component | Navigation Tab | Description |
|---|---|---|---|
| 0 / undefined | `walletOnboarding` | -- | First-time user onboarding |
| 1 | `bchWallet` | "BchWallet" / "Wallet" | BCH send/receive |
| 2 | `myTokens` | "MyTokens" / "Tokens" | Token list and management |
| 3 | `txHistory` | "TxHistory" / "History" | Transaction history |
| 4 | `connectDapp` | "WalletConnect" / "Connect" | DApp connections |
| 5 | `settingsMenu` | Settings icon | Settings (not in KeepAlive) |
| 6 | `createTokens` | -- | Token creation |
| 7 | `utxoManagement` | -- | UTXO consolidation |
| 8 | `sweepPrivateKey` | -- | Private key sweeping |
| 9 | `addWallet` | -- | Add new wallet |
| 10 | `hdAddresses` | -- | HD wallet address list |

### 7.2 Full Component Hierarchy

```
App.vue
└── RouterView
    └── WalletPage.vue
        ├── Header (Logo + Navigation Tabs)
        └── Main Content
            ├── walletOnboarding.vue (View 0)
            │   └── seedPhraseInput.vue
            ├── bchWallet.vue (View 1)
            │   └── qrCodeScanDialog.vue
            ├── myTokens.vue (View 2)
            │   ├── tokenItemFT.vue
            │   │   ├── TokenIcon.vue
            │   │   └── qrCodeScanDialog.vue
            │   └── tokenItemNFT.vue
            │       ├── nftChild.vue
            │       │   └── dialogNftIcon.vue
            │       ├── TokenIcon.vue
            │       └── qrCodeScanDialog.vue
            ├── txHistory.vue (View 3)
            │   └── transactionDialog.vue
            │       └── dialogNftIcon.vue
            ├── connectDapp.vue (View 4)
            │   ├── WCSessions.vue
            │   │   └── WC2ActiveSession.vue
            │   │       └── WC2SessionSettingsDialog.vue
            │   ├── CCSessions.vue
            │   └── qrCodeScanDialog.vue
            ├── settingsMenu.vue (View 5)
            │   ├── backupWallet.vue
            │   │   └── seedPhraseInput.vue
            │   ├── walletsOverview.vue
            │   └── LanguageSelector.vue
            ├── createTokens.vue (View 6)
            ├── utxoManagement.vue (View 7)
            ├── sweepPrivateKey.vue (View 8)
            │   └── qrCodeScanDialog.vue
            ├── addWallet.vue (View 9)
            │   └── seedPhraseInput.vue
            └── hdAddresses.vue (View 10)

    Dialog Components (opened programmatically via Quasar Dialog plugin):
        ├── WC2SessionRequestDialog.vue
        ├── WC2AddressSelectDialog.vue
        │   └── hdAddressSelect.vue
        ├── WC2TransactionRequest.vue
        ├── WCSignMessageRequest.vue
        ├── CCSessionProposalDialog.vue
        │   └── CCViewTemplateDialog.vue
        ├── CCSignTransactionDialog.vue
        ├── CCErrorDialog.vue
        └── alertDialog.vue
```

### 7.3 Component Reference Table

#### Core View Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `WalletPage` | `src/pages/WalletPage.vue` | 200 | Main container, view switching, wallet init |
| `bchWallet` | `src/components/bchWallet.vue` | 337 | BCH send/receive with QR and BIP21 |
| `walletOnboarding` | `src/components/walletOnboarding.vue` | 277 | 3-step onboarding flow |
| `myTokens` | `src/components/myTokens.vue` | 153 | Token list with search and filtering |
| `connectDapp` | `src/components/connectDapp.vue` | 149 | DApp connection hub |
| `settingsMenu` | `src/components/settingsMenu.vue` | 597 | Multi-section settings UI |

#### Token Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `tokenItemFT` | `src/components/tokenItems/tokenItemFT.vue` | 572 | Fungible token display and operations |
| `tokenItemNFT` | `src/components/tokenItems/tokenItemNFT.vue` | 806 | NFT group display and operations |
| `nftChild` | `src/components/tokenItems/nftChild.vue` | 466 | Individual NFT within a group |
| `dialogNftIcon` | `src/components/tokenItems/dialogNftIcon.vue` | 46 | Full-screen NFT image/video viewer |

#### History Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `txHistory` | `src/components/history/txHistory.vue` | 353 | Paginated transaction history |
| `transactionDialog` | `src/components/history/transactionDialog.vue` | 213 | Detailed transaction view |

#### Settings Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `addWallet` | `src/components/settings/addWallet.vue` | 175 | Add new wallet flow |
| `backupWallet` | `src/components/settings/backupWallet.vue` | 445 | Seed phrase backup and verification |
| `createTokens` | `src/components/settings/createTokens.vue` | 317 | Token creation interface |
| `hdAddresses` | `src/components/settings/hdAddresses.vue` | 275 | HD wallet address management |
| `sweepPrivateKey` | `src/components/settings/sweepPrivateKey.vue` | 89 | Sweep funds from WIF |
| `utxoManagement` | `src/components/settings/utxoManagement.vue` | 348 | UTXO consolidation and splitting |
| `walletsOverview` | `src/components/settings/walletsOverview.vue` | 276 | Multi-wallet management |

#### WalletConnect Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `WCSessions` | `src/components/walletconnect/WCSessions.vue` | 65 | Active WC session list |
| `WC2ActiveSession` | `src/components/walletconnect/WC2ActiveSession.vue` | 103 | Individual session display |
| `WC2SessionRequestDialog` | `src/components/walletconnect/WC2SessionRequestDialog.vue` | 60 | Session approval dialog |
| `WC2AddressSelectDialog` | `src/components/walletconnect/WC2AddressSelectDialog.vue` | 77 | HD address selection for sessions |
| `WC2SessionSettingsDialog` | `src/components/walletconnect/WC2SessionSettingsDialog.vue` | 174 | Auto-approval settings |
| `WC2TransactionRequest` | `src/components/walletconnect/WC2TransactionRequest.vue` | 403 | Transaction signing dialog |
| `WCSignMessageRequest` | `src/components/walletconnect/WCSignMessageRequest.vue` | 91 | Message signing dialog |
| `hdAddressSelect` | `src/components/walletconnect/hdAddressSelect.vue` | 305 | HD address picker (reusable) |

#### CashConnect Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `CCSessions` | `src/components/cashconnect/CCSessions.vue` | 113 | Active CC session list |
| `CCSessionProposalDialog` | `src/components/cashconnect/CCSessionProposalDialog.vue` | 185 | Session approval with template view |
| `CCSignTransactionDialog` | `src/components/cashconnect/CCSignTransactionDialog.vue` | 354 | Transaction signing dialog |
| `CCViewTemplateDialog` | `src/components/cashconnect/CCViewTemplateDialog.vue` | 58 | Wallet template JSON viewer |
| `CCErrorDialog` | `src/components/cashconnect/CCErrorDialog.vue` | 56 | Error display dialog |

#### General / Shared Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `alertDialog` | `src/components/general/alertDialog.vue` | 49 | Success/alert with txid display |
| `emojiItem` | `src/components/general/emojiItem.vue` | 33 | SVG emoji icon replacement |
| `LanguageSelector` | `src/components/general/LanguageSelector.vue` | 23 | Language dropdown |
| `seedPhraseInput` | `src/components/general/seedPhraseInput.vue` | 140 | 12/24 word seed phrase input with BIP39 validation |
| `TokenIcon` | `src/components/general/TokenIcon.vue` | 57 | Token icon with blockie fallback |

#### QR Components

| Component | Path | Lines | Purpose |
|---|---|---|---|
| `qrCodeScanDialog` | `src/components/qr/qrCodeScanDialog.vue` | 160 | QR scanner (web + Capacitor) |
| `qrScannerUi` | `src/components/qr/qrScannerUi.vue` | 118 | Scanner visual overlay |

---

## 8. Wallet Lifecycle

### 8.1 Wallet Creation

Wallet creation is handled by `src/utils/walletUtils.ts` and the `walletOnboarding.vue` / `addWallet.vue` components.

**Two wallet types**:

| Type | Class (mainnet) | Class (chipnet) | Features |
|---|---|---|---|
| Single-address | `Wallet` | `TestNetWallet` | One address, simpler, supports CashConnect |
| HD (Hierarchical Deterministic) | `HDWallet` | `TestNetHDWallet` | Multiple addresses, better privacy, no CashConnect |

**Creation flow**:
1. User enters a wallet name (validated: non-empty, max 50 chars, no zero-width/directional chars, no duplicates)
2. User selects wallet type (single or HD)
3. `Wallet.named(name)` or `HDWallet.named(name)` creates the wallet in IndexedDB
4. Wallet metadata is stored (creation date, type) in `settingsStore`
5. Backup status is set to `'none'`

**Import flow**:
1. User enters a 12 or 24 word BIP39 seed phrase (validated word-by-word)
2. User selects derivation path:
   - BCH standard: `m/44'/145'/0'/0/0`
   - bitcoin.com: `m/44'/0'/0'/0/0`
3. `Wallet.fromSeed(seed, derivationPath)` creates the wallet
4. Backup status is set to `'imported'`

### 8.2 Wallet Initialization Sequence

When a wallet is loaded (on app start or wallet switch), `initializeWallet()` runs:

```mermaid
sequenceDiagram
    participant WP as WalletPage
    participant S as Main Store
    participant E as Electrum
    participant WC as WalletConnect
    participant CC as CashConnect
    participant BCMR as BCMR Indexer

    WP->>S: setWallet(wallet)
    Note over S: Configure Electrum provider
    WP->>S: initializeWallet()
    
    S->>S: Verify wallet type metadata matches actual class
    
    par Non-blocking Electrum connect
        S->>E: provider.connect() (3s timeout)
    and Initialize WC + CC
        S->>WC: initializeWalletConnect()
        S->>CC: initializeCashConnect()
    end
    
    S->>S: Await Electrum connection
    
    alt Electrum failed
        S->>S: Show error, abort
    else Electrum connected
        S->>E: wallet.getUtxos()
        S->>S: Calculate balance from UTXOs
        S->>E: wallet.getMaxAmountToSend()
        S->>S: Update balance, walletUtxos, maxAmountToSend
        S->>S: updateTokenList() from UTXOs
        S->>S: setUpWalletSubscriptions()
        S->>BCMR: fetchTokenMetadata()
        S-->>S: fetchCauldronPrices() (fire-and-forget)
        S->>E: wallet.getHistory()
        S->>S: walletInitialized = true
        S->>S: hasPreGenesis() check
        
        opt authchains enabled
            S->>S: fetchAuthUtxos()
        end
    end
```

### 8.3 Multi-Wallet Management

- Up to **20 wallets** can be created
- Wallets are stored in IndexedDB (separate databases for mainnet `bitcoincash` and chipnet `bchtest`)
- `availableWallets` lists all wallets with network availability info (`hasMainnet`, `hasChipnet`)
- Switching wallets: `switchWallet(name)` handles network fallback (if wallet only exists on one network)
- Deleting wallets: Cannot delete the active wallet; removes from both network databases

### 8.4 Backup Status Tracking

Each wallet has a backup status:

| Status | Meaning | Visual Indicator |
|---|---|---|
| `none` | Wallet needs backup | Notification dot on settings |
| `imported` | Wallet was restored from seed | No indicator |
| `verified` | User passed the backup verification test | No indicator |

The backup verification flow in `backupWallet.vue` asks the user to identify 4 random words from their seed phrase.

---

## 9. Token System

### 9.1 CashTokens Support

Cashonize fully supports Bitcoin Cash's native CashTokens:

- **Fungible Tokens (FTs)**: Tracked by category ID and amount. Displayed with BCMR metadata (name, symbol, decimals, icon).
- **Non-Fungible Tokens (NFTs)**: Grouped by category. Each NFT has a commitment and optional capability (none, mutable, minting).

### 9.2 Token List Construction

The token list is built from wallet UTXOs in `storeUtils.ts`:

```
walletUtxos → tokenListFromUtxos() → TokenList
```

`TokenList` is an array of `TokenDataFT | TokenDataNFT`:

```typescript
interface TokenDataFT {
  category: string;
  amount: bigint;
  authUtxo?: Utxo;
}

interface TokenDataNFT {
  category: string;
  nfts: Utxo[];
  authUtxo?: Utxo;
}
```

Fungible tokens are aggregated by category (summing amounts across UTXOs). NFTs are grouped by category with individual UTXOs preserved.

### 9.3 BCMR Metadata

Token metadata is fetched from the [Bitcoin Cash Metadata Registries (BCMR)](https://github.com/bitjson/chip-bcmr) indexer:

| Network | Indexer URL |
|---|---|
| Mainnet | `https://bcmr.paytaca.com/api` |
| Chipnet | `https://bcmr-chipnet.paytaca.com/api` |

Metadata includes: name, description, symbol, decimals, icon URI, NFT-specific metadata (per commitment), and extensions.

Responses are validated against `BcmrIndexerResponseSchema` (Zod).

### 9.4 Token Display Filtering

Four filter modes controlled by `settingsStore.tokenDisplayFilter`:

| Filter | Behavior |
|---|---|
| `default` | Show all tokens except hidden ones |
| `all` | Show everything including hidden tokens |
| `favoritesOnly` | Show only favorited tokens |
| `hiddenOnly` | Show only hidden tokens |

Featured (favorited) tokens appear first in the list, ordered by the user's preference order.

### 9.5 Token Operations

| Operation | FT | NFT | Component |
|---|---|---|---|
| Send | Yes | Yes (single + batch) | `tokenItemFT`, `tokenItemNFT` |
| Burn | Yes (if enabled) | Yes (if enabled) | `tokenItemFT`, `nftChild` |
| Mint | -- | Yes (if minting capability) | `tokenItemNFT`, `nftChild` |
| Auth transfer | Yes | Yes | `tokenItemFT`, `tokenItemNFT` |
| Favorite/Hide | Yes | Yes | `tokenItemFT`, `tokenItemNFT` |
| Create | Yes | Yes | `createTokens` |

### 9.6 Cauldron DEX Integration

For mainnet fungible tokens, Cashonize fetches prices from the Cauldron DEX:

- API: `https://cauldron.quest/api/v1/valuelocked/{tokenId}`
- Calculates fiat value based on BCH/token liquidity ratio
- Displayed alongside token amounts when `showCauldronFTValue` is enabled
- Prices are fetched as fire-and-forget (non-critical)

### 9.7 Auth UTXO Tracking

When the `authchains` developer setting is enabled, Cashonize queries ChainGraph to identify auth UTXOs:

- Queries the auth head transaction for each token category
- Marks UTXOs that hold the auth head as `authUtxo` in the token list
- Enables auth transfer operations for token creators

---

## 10. External Services & APIs

### Network Services

| Service | Protocol | Purpose | Configuration |
|---|---|---|---|
| **Electrum servers** | WebSocket (wss) | Blockchain data, UTXOs, history, subscriptions | Mainnet: `electrum.imaginary.cash:50004`, Chipnet: `chipnet.bch.ninja:50004` (configurable) |
| **WalletConnect Cloud Relay** | WebSocket | DApp connection brokering | Project ID: `3fd234b8e2cd0e1da4bc08a0011bbf64` |

### Data APIs

| Service | URL | Purpose | Validation |
|---|---|---|---|
| **BCMR Indexer (Mainnet)** | `https://bcmr.paytaca.com/api` | Token metadata | `BcmrIndexerResponseSchema` |
| **BCMR Indexer (Chipnet)** | `https://bcmr-chipnet.paytaca.com/api` | Token metadata (testnet) | `BcmrIndexerResponseSchema` |
| **ChainGraph** | `https://gql.chaingraph.pat.mn/v1/graphql` | Auth UTXO queries (GraphQL) | `ChaingraphAuthHeadSchema` |
| **Cauldron DEX** | `https://cauldron.quest/api/v1/valuelocked/{id}` | Token prices | `CauldronValueLockedSchema` |

### Exchange Rate Providers

| Provider | URL | Validation |
|---|---|---|
| **Default** | mainnet-js built-in | -- |
| **BitPay** | `https://bitpay.com/rates/BCH` | `BitpayRatesSchema` |
| **CoinGecko** | `https://api.coingecko.com/api/v3/simple/price` | `CoinGeckoRatesSchema` |
| **Coinbase** | `https://api.coinbase.com/v2/exchange-rates` | `CoinbaseRatesSchema` |

### Other Services

| Service | URL | Purpose |
|---|---|---|
| **GitHub API** | `https://api.github.com/repos/cashonize/cashonize-wallet/releases/latest` | Desktop update checking |
| **Plausible Analytics** | `https://plausible.io/js/script.js` | Web analytics (cashonize.com) |
| **IPFS Gateway** | `https://w3s.link/ipfs/` (configurable) | NFT media content |

---

## 11. Build System & Configuration

### 11.1 Quasar Framework Configuration (`quasar.config.ts`)

| Setting | Value |
|---|---|
| **Boot files** | `i18n`, `qrCodeComponent` (always); `deepLinking` (Capacitor only) |
| **CSS** | `app.css` |
| **Extras** | `roboto-font`, `material-icons` |
| **Build target (browser)** | ES2022 |
| **Build target (node)** | Node 20 |
| **Router mode** | History |
| **TypeScript** | Strict mode enabled |
| **Framework plugins** | `Notify`, `Dialog` |
| **Custom elements** | `qr-code` tag (from `@bitjson/qr-code`) |

### 11.2 Build Targets

| Target | Command | Output |
|---|---|---|
| **SPA (Web)** | `yarn quasar build` | `dist/spa/` |
| **Electron (Desktop)** | `yarn quasar build --mode electron` | `dist/electron/Packaged/` |
| **Capacitor (Android)** | `yarn quasar build --mode capacitor` | Android APK |

### 11.3 Electron Configuration

- **App ID**: `com.cashonize.wallet`
- **Windows**: NSIS installer with desktop shortcut
- **Linux**: AppImage target
- **Window state**: Persisted via `electron-store` (bounds, maximized state)
- **Security**: Context isolation enabled, external links open in default browser
- **DevTools**: Enabled in debug mode, disabled in production

### 11.4 Capacitor Configuration

- **App ID**: `com.cashonize.wallet`
- **Android scheme**: HTTPS
- **Dependencies**: `@capacitor/android`, `@capacitor/app`, `@capacitor-community/barcode-scanner`

### 11.5 Bundle Analysis

The build includes `rollup-plugin-visualizer` which generates `dist/stats.html` for bundle size analysis.

### 11.6 TypeScript Configuration

- Extends `.quasar/tsconfig.json` (generated by Quasar)
- Strict mode enabled
- Includes `vitest/globals` types

### 11.7 ESLint Configuration

- Base: Quasar recommended + JS recommended + Vue essential
- TypeScript: Type-checked rules via `@vue/eslint-config-typescript`
- Enforces consistent type imports
- Warns on: unsafe enum comparison, floating promises, misused promises, require-await
- Ignores: `src-electron` directory

### 11.8 PostCSS Configuration

- Plugin: `autoprefixer`
- Targets: Last 4 versions of Chrome, Firefox, Edge, Safari (desktop + mobile)

### 11.9 Development Commands

| Command | Purpose |
|---|---|
| `yarn dev` | Start Quasar dev server (opens browser) |
| `yarn build` | Production SPA build |
| `yarn lint` | Run ESLint |
| `yarn test` | Run Vitest tests |
| `yarn vue-tsc --noEmit` | TypeScript type checking |

---

## 12. Testing

### 12.1 Configuration

- **Framework**: Vitest ^4.0.18
- **Environment**: Node.js
- **Globals**: Enabled (no imports needed for `describe`, `it`, `expect`)
- **Root**: `./test`
- **Setup file**: `test/setup.ts` (mocks `localStorage`, `navigator`, `history`, `addEventListener`, `dispatchEvent`)
- **Path alias**: `src` maps to `./src`

### 12.2 Test Coverage

| Test File | Lines | What It Tests |
|---|---|---|
| `walletUtils.test.ts` | 912 | Wallet name validation, creation (single + HD), import (single + HD), derivation paths, error handling |
| `bip21.test.ts` | 241 | BIP21 URI parsing, amount validation, parameters, edge cases, error cases |
| `store.switchWallet.test.ts` | 318 | Wallet switching (mainnet/chipnet), state updates, network fallback, deletion |
| `store.navigation.test.ts` | ~100 | View stack, `changeView`, `canGoBack`, deduplication, `pushState` behavior |
| `wcSigning.test.ts` | 46 | Transaction signing with stringified and hex transaction formats |
| `utils.test.ts` | ~30 | `parseExtendedJson` for BigInt/Uint8Array handling |

### 12.3 Mock Strategy

**Browser globals** (`test/setup.ts`): Mocks `localStorage` (in-memory Map), `navigator`, `history.pushState`, `addEventListener`, `dispatchEvent`.

**Wallet classes** (`test/mocks/`): Mocks `Wallet`, `TestNetWallet`, `HDWallet`, `TestNetHDWallet` with controlled behavior. Mocks `IndexedDBProvider`, `dbUtils`, and store functions.

---

## 13. CI/CD

### 13.1 CI Workflow (`.github/workflows/ci.yml`)

**Triggers**: Push and pull requests to `main` branch

**Steps**:
1. Checkout code
2. Setup Node.js v24 with yarn cache
3. Install yarn v1.22.22
4. `yarn install --frozen-lockfile`
5. `npx quasar prepare` (generates TypeScript path aliases)
6. `yarn lint` (ESLint)
7. `yarn vue-tsc --noEmit` (TypeScript type checking)
8. `yarn test` (Vitest)

**Runner**: `ubuntu-latest`

### 13.2 Release Workflow (`.github/workflows/release.yml`)

**Triggers**: Push of version tags matching `v*` (e.g., `v1.0.0`)

**Strategy**: Matrix build across 3 platforms:
- `ubuntu-latest` (Linux AppImage)
- `windows-latest` (Windows NSIS installer)
- `macos-latest` (macOS build)

**Steps**:
1. Checkout code
2. Setup Node.js v24 with yarn cache
3. Install yarn v1.22.22
4. `yarn install --frozen-lockfile`
5. `npx quasar build --mode electron --publish never`
6. Upload `dist/electron/Packaged/` as build artifacts

---

## 14. Internationalization

### 14.1 Setup

- **Library**: `vue-i18n` ^11.2.8
- **Boot file**: `src/boot/i18n.ts`
- **Locale detection**: Browser language preference, overridden by `localStorage` setting
- **Fallback**: English (`en`)

### 14.2 Supported Locales

| Locale | Language | File |
|---|---|---|
| `en` | English | `src/i18n/locales/en.json` (866+ keys) |
| `es` | Spanish | `src/i18n/locales/es.json` |
| `fr` | French | `src/i18n/locales/fr.json` |

### 14.3 Translation Structure

Translations are organized by feature area:

```
{
  "common": { ... },
  "wallet": { ... },
  "tokens": { ... },
  "history": { ... },
  "settings": { ... },
  "walletConnect": { ... },
  "cashConnect": { ... },
  "dapp": { ... },
  "store": { ... },
  "exchangeRate": { ... }
}
```

### 14.4 Usage Patterns

- **In components**: `const { t } = useI18n()` then `t('key')`
- **In stores**: `const { t } = i18n.global` (direct import from boot file)
- **With parameters**: `t('key', { param: value })`
- **In templates**: `{{ t('key') }}` or `<i18n-t keypath="key">` for complex interpolation

---

## 15. Styling

### 15.1 CSS Framework

Cashonize uses **chota** (^0.9.2), a lightweight CSS framework (~3KB gzipped), supplemented with custom styles.

### 15.2 CSS Variables

Primary color and theming are defined via CSS custom properties in `src/css/app.css`:

```css
:root {
  --color-primary: #0ac18f;  /* Cashonize green */
}
```

### 15.3 Dark Mode

Dark mode is implemented via:
1. A `dark` class on `<body>`
2. CSS variable overrides for dark theme
3. System preference detection: `window.matchMedia("(prefers-color-scheme: dark)")`
4. User toggle persisted to `localStorage`

### 15.4 Responsive Breakpoints

| Breakpoint | Usage |
|---|---|
| `< 480px` | Mobile: shortened tab labels ("Wallet", "Tokens", "History", "Connect") |
| `< 570px` | Hide HD "Addresses" tab |
| `< 600px` | Various layout adjustments |
| `< 850px` | Wider layout adjustments |

### 15.5 Quasar Integration

- **Quasar plugins**: `Notify` (toast notifications), `Dialog` (modal dialogs)
- **Quasar extras**: Roboto font, Material Icons
- **Quasar components**: Used for dialogs (`q-dialog`, `q-card`), toggles, and notifications

---

## Appendix: Key Type Definitions

### WalletType

```typescript
type WalletType = Wallet | TestNetWallet | HDWallet | TestNetHDWallet;
```

### TokenList

```typescript
type TokenList = (TokenDataNFT | TokenDataFT)[];

interface TokenDataFT {
  category: string;
  amount: bigint;
  authUtxo?: Utxo;
}

interface TokenDataNFT {
  category: string;
  nfts: Utxo[];
  authUtxo?: Utxo;
}
```

### BcmrTokenMetadata

```typescript
interface BcmrTokenMetadata {
  name: string;
  description: string;
  token: { category: string; decimals?: number; symbol: string };
  is_nft?: boolean;
  nfts?: Record<string, BcmrNftMetadata>;
  uris?: Record<string, string>;
  extensions?: BcmrExtensions;
}
```

### DappMetadata

```typescript
interface DappMetadata {
  description: string;
  icons: string[];
  name: string;
  url: string;
}
```

### Currency

```typescript
type Currency = "usd" | "eur" | "gbp" | "cad" | "aud";
```

---

*This report was generated by analyzing the Cashonize wallet repository at version 0.6.0. For the latest information, refer to the [official repository](https://github.com/cashonize/cashonize-wallet).*
