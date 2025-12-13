# 📋 CashScript Repository - Comprehensive Report

## Executive Summary

**CashScript** is a high-level programming language and SDK for creating smart contracts on Bitcoin Cash (BCH). It provides a Solidity-inspired syntax that compiles down to Bitcoin Script (BCH's native virtual machine language). The repository is a TypeScript monorepo containing the compiler (`cashc`), the SDK (`cashscript`), and shared utilities.

---

## 🏗️ Repository Architecture

### Monorepo Structure

The project uses **Yarn Workspaces + Lerna** for monorepo management with independent versioning.

```
cashscript/
├── packages/
│   ├── cashc/         # Compiler package
│   ├── cashscript/    # SDK package  
│   └── utils/         # Shared utilities
├── examples/          # Example contracts and usage
├── website/           # Documentation site (cashscript.org)
└── jest/              # Test reporters
```

---

## 📦 Package Details

### 1. `@cashscript/cashc` - The Compiler

**Purpose:** Compiles `.cash` smart contract files into JSON/TypeScript artifacts.

#### Compiler Pipeline

```
┌─────────────┐    ┌─────────────┐    ┌─────────────┐    ┌─────────────┐
│   Lexing    │───►│   Parsing   │───►│  Semantic   │───►│    Code     │
│   (ANTLR)   │    │   (ANTLR)   │    │  Analysis   │    │ Generation  │
└─────────────┘    └─────────────┘    └─────────────┘    └─────────────┘
                                                                │
                                                                ▼
                                      ┌─────────────────────────────────┐
                                      │    Bytecode Optimization        │
                                      │  (100+ provable optimizations)  │
                                      └─────────────────────────────────┘
                                                                │
                                                                ▼
                                              ┌─────────────────────────┐
                                              │   Artifact Generation   │
                                              │    (.json or .ts)       │
                                              └─────────────────────────┘
```

#### Key Files & Functions

**Entry Point** (`packages/cashc/src/index.ts`):
```typescript
export * from './Errors.js';
export * as utils from '@cashscript/utils';
export { compileFile, compileString } from './compiler.js';

export const version = '0.12.0';
```

**Main Compiler** (`packages/cashc/src/compiler.ts`):
- `compileString(code: string): Artifact` - Compile CashScript source code
- `compileFile(codeFile: PathLike): Artifact` - Compile from file path
- `parseCode(code: string): Ast` - Parse into AST only

**Compilation Stages:**

1. **Lexing/Parsing** - Uses ANTLR4 grammar (`src/grammar/CashScript.g4`)
2. **AST Building** - `AstBuilder.ts` converts parse tree to typed AST
3. **Symbol Table** - `SymbolTableTraversal.ts` resolves identifiers
4. **Type Checking** - `TypeCheckTraversal.ts` validates types
5. **Final Require Check** - `EnsureFinalRequireTraversal.ts` ensures functions end with require
6. **Code Generation** - `GenerateTargetTraversal.ts` emits Bitcoin Script opcodes
7. **Optimization** - Applies 100+ bytecode optimizations (see `optimisations.ts`)

#### CLI Tool (`packages/cashc/src/cashc-cli.ts`)

```bash
cashc [options] [source_file]

Options:
  -o, --output <path>    Output artifact file path
  -h, --hex              Output hex bytecode only
  -A, --asm              Output ASM format only
  -c, --opcount          Display opcode count
  -s, --size             Display bytecode size
  -f, --format <format>  Output format (json | ts)
```

#### AST Structure (`packages/cashc/src/ast/AST.ts`)

The AST uses the Visitor pattern with these node types:

| Category | Nodes |
|----------|-------|
| **Top Level** | `SourceFileNode`, `ContractNode`, `FunctionDefinitionNode` |
| **Statements** | `VariableDefinitionNode`, `AssignNode`, `BranchNode`, `RequireNode`, `TimeOpNode` |
| **Expressions** | `BinaryOpNode`, `UnaryOpNode`, `NullaryOpNode`, `CastNode`, `FunctionCallNode`, `IdentifierNode` |
| **Literals** | `BoolLiteralNode`, `IntLiteralNode`, `StringLiteralNode`, `HexLiteralNode` |

---

### 2. `cashscript` - The SDK

**Purpose:** JavaScript/TypeScript SDK for deploying and interacting with compiled CashScript contracts.

#### Key Exports (`packages/cashscript/src/index.ts`):

```typescript
export { default as SignatureTemplate } from './SignatureTemplate.js';
export { Contract } from './Contract.js';
export { TransactionBuilder } from './TransactionBuilder.js';
export {
  type ConstructorArgument,
  type FunctionArgument,
  type EncodedConstructorArgument,
  type EncodedFunctionArgument,
  encodeFunctionArgument,
} from './Argument.js';
export type { Artifact, AbiFunction, AbiInput } from '@cashscript/utils';
export * as utils from '@cashscript/utils';
export * from './interfaces.js';
export * from './Errors.js';
export {
  type NetworkProvider,
  BitcoinRpcNetworkProvider,
  ElectrumNetworkProvider,
  FullStackNetworkProvider,
  MockNetworkProvider,
} from './network/index.js';
export { randomUtxo, randomToken, randomNFT } from './utils.js';
export * from './walletconnect-utils.js';
```

#### Core Classes

**`Contract`** (`packages/cashscript/src/Contract.ts`)

The main class for instantiating smart contracts:

```typescript
const contract = new Contract(artifact, [constructorArg1, ...], { provider });

// Properties
contract.address        // Contract's P2SH address
contract.tokenAddress   // Token-aware address
contract.bytecode       // Hex-encoded bytecode
contract.bytesize       // Size in bytes
contract.opcount        // Opcode count
contract.unlock         // Object with unlock functions

// Methods
contract.getBalance()   // Get total satoshis
contract.getUtxos()     // Get spendable UTXOs
```

**`TransactionBuilder`** (`packages/cashscript/src/TransactionBuilder.ts`)

Fluent API for building transactions:

```typescript
const builder = new TransactionBuilder({ provider })
  .addInput(utxo, contract.unlock.functionName(args...))
  .addOutput({ to: address, amount: 10000n })
  .addOpReturnOutput(['data'])
  .setLocktime(blockHeight);

// Execute
const txDetails = await builder.send();
const hex = builder.build();
const debugResults = builder.debug();
```

Key methods:
- `addInput(utxo, unlocker, options?)` - Add UTXO input
- `addInputs(utxos[], unlocker)` - Add multiple inputs
- `addOutput(output)` / `addOutputs(outputs[])` - Add outputs
- `addOpReturnOutput(chunks[])` - Add OP_RETURN data
- `setLocktime(locktime)` - Set transaction locktime
- `build()` - Build raw transaction hex
- `send()` - Broadcast to network
- `debug()` - Debug with Libauth VM
- `getVmResourceUsage()` - Get VM resource metrics
- `getBitauthUri()` - Generate Bitauth IDE link

**`SignatureTemplate`** (`packages/cashscript/src/SignatureTemplate.ts`)

Template for signature generation:

```typescript
const template = new SignatureTemplate(
  privateKey,          // Uint8Array | string (WIF/hex) | Keypair
  hashType?,           // HashType.SIGHASH_ALL | SIGHASH_UTXOS (default)
  signatureAlgorithm?  // SignatureAlgorithm.SCHNORR (default)
);

template.generateSignature(payload);
template.getPublicKey();
template.unlockP2PKH();  // Create P2PKH unlocker
```

#### Network Providers

All providers implement `NetworkProvider` interface:

```typescript
interface NetworkProvider {
  network: Network;
  getUtxos(address: string): Promise<Utxo[]>;
  getBlockHeight(): Promise<number>;
  getRawTransaction(txid: string): Promise<string>;
  sendRawTransaction(txHex: string): Promise<string>;
}
```

| Provider | Description |
|----------|-------------|
| `ElectrumNetworkProvider` | Connects to Electrum servers (default) |
| `BitcoinRpcNetworkProvider` | Direct Bitcoin RPC connection |
| `FullStackNetworkProvider` | FullStack.cash API |
| `MockNetworkProvider` | In-memory mock for testing |

Supported networks: `mainnet`, `testnet3`, `testnet4`, `chipnet`, `mocknet`, `regtest`

---

### 3. `@cashscript/utils` - Shared Utilities

**Purpose:** Shared utilities used by both compiler and SDK.

#### Exports (`packages/utils/src/index.ts`):

```typescript
export * from './artifact.js';
export * from './bip68.js';
export * from './bitauth-script.js';
export * from './data.js';
export * from './hash.js';
export * from './script.js';
export * from './source-map.js';
export * from './types.js';
```

#### Key Modules

**`artifact.ts`** - Artifact structure:
```typescript
interface Artifact {
  contractName: string;
  constructorInputs: readonly AbiInput[];
  abi: readonly AbiFunction[];
  bytecode: string;           // ASM format
  source: string;             // Original source code
  debug?: DebugInformation;   // Source maps, logs, requires
  compiler: { name: string; version: string };
  updatedAt: string;
}
```

**`types.ts`** - Type system:
- `PrimitiveType`: `INT`, `BOOL`, `STRING`, `PUBKEY`, `SIG`, `DATASIG`, `ANY`
- `BytesType`: Fixed or unbounded bytes (`bytes`, `bytes20`, `bytes32`)
- `ArrayType`: Array of elements
- `TupleType`: Pair of values (from `.split()`)

**`script.ts`** - Script manipulation:
- `scriptToAsm()` / `asmToScript()`
- `scriptToBytecode()` / `bytecodeToScript()`
- `countOpcodes()` / `calculateBytesize()`
- `optimiseBytecode()` - Apply optimizations
- `generateRedeemScript()` - Create full redeem script

**`data.ts`** - Data encoding:
- `encodeBool()` / `decodeBool()`
- `encodeInt()` / `decodeInt()`
- `encodeString()` / `decodeString()`

**`hash.ts`** - Cryptographic hashing (via libauth)

---

## 📜 The CashScript Language

### Grammar Overview

CashScript uses ANTLR4 for parsing. Key language constructs:

**Contract Structure:**
```solidity
pragma cashscript ^0.12.0;

contract ContractName(type param1, type param2) {
    function functionName(type arg1, type arg2) {
        // statements
        require(condition);
    }
}
```

**Types:**

| Type | Description |
|------|-------------|
| `int` | Arbitrary-precision integer |
| `bool` | Boolean |
| `string` | UTF-8 string |
| `bytes` / `bytesN` | Byte array (fixed or unbounded) |
| `pubkey` | Public key (33 bytes) |
| `sig` | Signature |
| `datasig` | Data signature |

**Built-in Functions:**

| Function | Parameters | Returns |
|----------|------------|---------|
| `abs(x)` | int | int |
| `min(a, b)` | int, int | int |
| `max(a, b)` | int, int | int |
| `within(x, min, max)` | int, int, int | bool |
| `ripemd160(x)` | any | bytes20 |
| `sha1(x)` | any | bytes20 |
| `sha256(x)` | any | bytes32 |
| `hash160(x)` | any | bytes20 |
| `hash256(x)` | any | bytes32 |
| `checkSig(s, pk)` | sig, pubkey | bool |
| `checkMultiSig(sigs[], pks[])` | sig[], pubkey[] | bool |
| `checkDataSig(s, msg, pk)` | datasig, bytes, pubkey | bool |

**Introspection (Covenants):**
```solidity
tx.inputs[i].value                  // int
tx.inputs[i].lockingBytecode        // bytes
tx.inputs[i].outpointTransactionHash // bytes32
tx.inputs[i].outpointIndex          // int
tx.inputs[i].unlockingBytecode      // bytes
tx.inputs[i].sequenceNumber         // int
tx.inputs[i].tokenCategory          // bytes
tx.inputs[i].nftCommitment          // bytes
tx.inputs[i].tokenAmount            // int

tx.outputs[i].value                 // int
tx.outputs[i].lockingBytecode       // bytes
tx.outputs[i].tokenCategory         // bytes
tx.outputs[i].nftCommitment         // bytes
tx.outputs[i].tokenAmount           // int

this.activeInputIndex               // int
this.activeBytecode                 // bytes
tx.inputs.length                    // int
tx.outputs.length                   // int
tx.version                          // int
tx.locktime                         // int
```

**Time Operations:**
```solidity
require(tx.time >= blockHeight);   // OP_CHECKLOCKTIMEVERIFY
require(this.age >= blocks);        // OP_CHECKSEQUENCEVERIFY
```

**Locking Bytecode Constructors:**
```solidity
new LockingBytecodeP2PKH(bytes20 pkh)
new LockingBytecodeP2SH20(bytes20 scriptHash)
new LockingBytecodeP2SH32(bytes32 scriptHash)
new LockingBytecodeNullData(bytes[] chunks)
```

---

## 🔄 Data Flow

### Compilation Flow

```
┌──────────────┐
│  .cash file  │
└──────┬───────┘
       │ compileFile()
       ▼
┌──────────────┐    ┌──────────────┐
│    Lexer     │───►│    Parser    │
│  (ANTLR4)    │    │   (ANTLR4)   │
└──────────────┘    └──────┬───────┘
                           │ AstBuilder
                           ▼
┌───────────────────────────────────────────────────────────┐
│                          AST                              │
│  SourceFileNode → ContractNode → FunctionDefinitionNode   │
└────────────────────────────┬──────────────────────────────┘
                             │
       ┌─────────────────────┼─────────────────────┐
       │                     │                     │
       ▼                     ▼                     ▼
┌──────────────┐    ┌──────────────┐    ┌──────────────┐
│SymbolTable   │───►│ TypeCheck    │───►│FinalRequire  │
│ Traversal    │    │ Traversal    │    │ Traversal    │
└──────────────┘    └──────────────┘    └──────────────┘
                             │
                             ▼
               ┌─────────────────────────┐
               │ GenerateTargetTraversal │
               │  (emit Bitcoin Script)  │
               └────────────┬────────────┘
                            │
                            ▼
               ┌─────────────────────────┐
               │  optimiseBytecode()     │
               │  (100+ optimizations)   │
               └────────────┬────────────┘
                            │
                            ▼
               ┌─────────────────────────┐
               │   generateArtifact()    │
               │   .json / .ts output    │
               └─────────────────────────┘
```

### Runtime Flow

```
┌──────────────┐
│   Artifact   │
│   (.json)    │
└──────┬───────┘
       │
       ▼
┌───────────────────────────────────────────────┐
│   new Contract(artifact, args[], { provider })│
├───────────────────────────────────────────────┤
│  • encodeConstructorArguments()               │
│  • generateRedeemScript()                     │
│  • scriptToAddress() → contract.address       │
│  • createUnlocker() for each function         │
└──────────────────────────┬────────────────────┘
                           │
                           ▼
┌───────────────────────────────────────────────┐
│           TransactionBuilder                  │
├───────────────────────────────────────────────┤
│  .addInput(utxo, contract.unlock.fn(args))    │
│  .addOutput({ to: address, amount: 10000n })  │
└──────────────────────────┬────────────────────┘
                           │
                           ▼
┌───────────────────────────────────────────────┐
│            buildLibauthTransaction()          │
├───────────────────────────────────────────────┤
│  • For each input:                            │
│    - generateUnlockingBytecode()              │
│    - (SignatureTemplate creates signatures)   │
│  • Encode outputs with libauth                │
│  • Validate max fee & token burn              │
└──────────────────────────┬────────────────────┘
                           │
                           ▼
┌───────────────────────────────────────────────┐
│              .send() / .build()               │
├───────────────────────────────────────────────┤
│  • debug() - validate locally with libauth VM │
│  • provider.sendRawTransaction() - broadcast  │
└───────────────────────────────────────────────┘
```

---

## 📁 File Dependencies

```
packages/cashc/
├── src/
│   ├── index.ts              ─────► exports compiler API
│   ├── compiler.ts           ─────► main compilation logic
│   │   ├── grammar/*         ◄───── ANTLR-generated parser
│   │   ├── ast/AstBuilder.ts ◄───── parse tree → AST
│   │   ├── semantic/*        ◄───── symbol table, type checking
│   │   └── generation/*      ◄───── AST → Bitcoin Script
│   └── artifact/Artifact.ts  ─────► creates output artifact

packages/cashscript/
├── src/
│   ├── index.ts              ─────► exports SDK API
│   ├── Contract.ts           ─────► contract instantiation
│   │   └── @cashscript/utils ◄───── generateRedeemScript, scriptToAddress
│   ├── TransactionBuilder.ts ─────► transaction building
│   │   ├── utils.ts          ◄───── sighash, encoding
│   │   ├── network/*         ◄───── network providers
│   │   └── libauth-template/ ◄───── debugging integration
│   └── SignatureTemplate.ts  ─────► signature generation

packages/utils/
├── src/
│   ├── artifact.ts           ─────► Artifact interface
│   ├── types.ts              ─────► Type system (PrimitiveType, etc.)
│   ├── script.ts             ─────► script encoding/decoding
│   │   └── optimisations.ts  ◄───── bytecode optimizations
│   ├── data.ts               ─────► int/bool/string encoding
│   ├── hash.ts               ─────► cryptographic hashes
│   └── source-map.ts         ─────► debugging source maps
```

---

## 🧪 Example Contracts

### P2PKH (Pay to Public Key Hash)

```solidity
pragma cashscript ^0.12.0;

contract P2PKH(bytes20 pkh) {
    // Require pk to match stored pkh and signature to match
    function spend(pubkey pk, sig s) {
        require(hash160(pk) == pkh);
        require(checkSig(s, pk));
    }
}
```

### Transfer with Timeout

```solidity
pragma cashscript ^0.12.0;

contract TransferWithTimeout(
    pubkey sender,
    pubkey recipient,
    int timeout
) {
    // Require recipient's signature to match
    function transfer(sig recipientSig) {
        require(checkSig(recipientSig, recipient));
    }

    // Require timeout time to be reached and sender's signature to match
    function timeout(sig senderSig) {
        require(checkSig(senderSig, sender));
        require(tx.time >= timeout);
    }
}
```

### Mecenas (Recurring Payments)

```solidity
pragma cashscript ^0.12.0;

contract Mecenas(bytes20 recipient, bytes20 funder, int pledge) {
    function receive() {
        // Check that the first output sends to the recipient
        require(tx.outputs[0].lockingBytecode == new LockingBytecodeP2PKH(recipient));

        int minerFee = 1000;
        int currentValue = tx.inputs[this.activeInputIndex].value;
        int changeValue = currentValue - pledge - minerFee;

        // If there is not enough left for *another* pledge after this one,
        // we send the remainder to the recipient
        // Otherwise we send the remainder to the recipient and the change back to the contract
        if (changeValue <= pledge + minerFee) {
            require(tx.outputs[0].value == currentValue - minerFee);
        } else {
            require(tx.outputs[0].value == pledge);
            require(tx.outputs[1].lockingBytecode == tx.inputs[this.activeInputIndex].lockingBytecode);
            require(tx.outputs[1].value == changeValue);
        }
    }

    function reclaim(pubkey pk, sig s) {
        require(hash160(pk) == funder);
        require(checkSig(s, pk));
    }
}
```

### HODL Vault (Price Oracle)

```solidity
pragma cashscript ^0.12.0;

contract HodlVault(
    pubkey ownerPk,
    pubkey oraclePk,
    int minBlock,
    int priceTarget
) {
    function spend(sig ownerSig, datasig oracleSig, bytes oracleMessage) {
        // message: { blockHeight, price }
        bytes4 blockHeightBin, bytes4 priceBin = oracleMessage.split(4);
        int blockHeight = int(blockHeightBin);
        int price = int(priceBin);

        // Check that blockHeight is after minBlock and not in the future
        require(blockHeight >= minBlock);
        require(tx.time >= blockHeight);

        // Check that current price is at least priceTarget
        require(price >= priceTarget);

        // Handle necessary signature checks
        require(checkDataSig(oracleSig, oracleMessage, oraclePk));
        require(checkSig(ownerSig, ownerPk));
    }
}
```

---

## ⚡ Bytecode Optimizations

The compiler applies **100+ optimizations** to reduce bytecode size. Key categories:

**Hardcoded Arithmetic:**
```
OP_1 OP_ADD          → OP_1ADD
OP_1 OP_SUB          → OP_1SUB
OP_SHA256 OP_SHA256  → OP_HASH256
OP_SHA256 OP_RIPEMD160 → OP_HASH160
```

**Stack Operations:**
```
OP_0 OP_PICK         → OP_DUP
OP_1 OP_PICK         → OP_OVER
OP_1 OP_ROLL         → OP_SWAP
OP_2 OP_ROLL         → OP_ROT
OP_DROP OP_DROP      → OP_2DROP
OP_SWAP OP_SWAP      → (removed)
```

**Verify Merging:**
```
OP_EQUAL OP_VERIFY   → OP_EQUALVERIFY
OP_NUMEQUAL OP_VERIFY → OP_NUMEQUALVERIFY
OP_CHECKSIG OP_VERIFY → OP_CHECKSIGVERIFY
```

---

## 🐛 Debugging Support

CashScript provides rich debugging capabilities:

**Console.log in Contracts:**
```solidity
console.log(variable, "message");
```

**Transaction Debugging:**
```typescript
const results = builder.debug();
const vmUsage = builder.getVmResourceUsage(verbose);
const bitauthUri = builder.getBitauthUri(); // Link to Bitauth IDE
```

**Error Types:**
- `FailedRequireError` - Includes source line, message, and artifact context
- `FailedTransactionError` - Transaction-level failures
- `FailedTransactionEvaluationError` - VM evaluation failures

---

## 🌐 Network Support

| Network | Chain | Default Electrum Server |
|---------|-------|-------------------------|
| `mainnet` | BCH Mainnet | bch.imaginary.cash |
| `testnet3` | Testnet 3 | testnet.imaginary.cash |
| `testnet4` | Testnet 4 | testnet4.imaginary.cash |
| `chipnet` | Chipnet | chipnet.bch.ninja |
| `mocknet` | In-memory | N/A |
| `regtest` | Local regtest | Custom |

---

## 🔑 Key Technologies

- **ANTLR4** - Parser generator for CashScript grammar
- **libauth** - Bitcoin Cash primitives (signing, encoding, VM)
- **Electrum** - Network communication protocol
- **Lerna** - Monorepo package management
- **Jest** - Testing framework
- **TypeScript** - Language for all packages

---

## 📊 Summary Statistics

| Metric | Value |
|--------|-------|
| Packages | 3 (cashc, cashscript, utils) |
| Language Types | 7 (int, bool, string, bytes, pubkey, sig, datasig) |
| Built-in Functions | 11 |
| Bytecode Optimizations | 100+ |
| Example Contracts | 6 |
| Supported Networks | 6 |
| Current Version | 0.12.0 |

---

## 🚀 Quick Start

### Installation

```bash
# Install the compiler globally
npm install -g cashc

# Install the SDK in your project
npm install cashscript
```

### Basic Usage

**1. Write a contract (`mycontract.cash`):**
```solidity
pragma cashscript ^0.12.0;

contract MyContract(bytes20 ownerPkh) {
    function spend(pubkey ownerPk, sig ownerSig) {
        require(hash160(ownerPk) == ownerPkh);
        require(checkSig(ownerSig, ownerPk));
    }
}
```

**2. Compile the contract:**
```bash
cashc mycontract.cash -o mycontract.json
```

**3. Use in TypeScript/JavaScript:**
```typescript
import { Contract, ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import artifact from './mycontract.json';

// Setup
const provider = new ElectrumNetworkProvider('chipnet');
const ownerPkh = hash160(ownerPubKey);

// Instantiate contract
const contract = new Contract(artifact, [ownerPkh], { provider });

// Get UTXOs and spend
const utxos = await contract.getUtxos();
const tx = await new TransactionBuilder({ provider })
  .addInput(utxos[0], contract.unlock.spend(ownerPubKey, new SignatureTemplate(privateKey)))
  .addOutput({ to: recipientAddress, amount: 10000n })
  .send();
```

---

*This report was auto-generated from codebase analysis.*

