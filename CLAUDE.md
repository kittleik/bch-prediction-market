# BCH Prediction Market - Project Rules

## Documentation References

When working with CashScript smart contracts, refer to these documentation sources:

- **CashScript Language Docs**: `src/docs/cashscript/` (split into 6 chapters)
  - ch1_introduction/ - Overview and basics
  - ch2_basics/ - Language fundamentals
  - ch3_contracts/ - Contract structure and functions
  - ch4_typescript_sdk/ - SDK usage and examples
  - ch5_guides/ - Practical guides and patterns
  - ch6_releases/ - Version history and changes

- **CashScript SDK Reference**: `cashscript_sdk_documentation.md` (comprehensive API reference)

## Documentation Requirements

**IMPORTANT: Always update relevant documentation when making code changes.**

When modifying code in this project, you MUST:

1. **Smart Contracts (`contracts/*.cash`)**
   - Update `contracts/README.md` with any changes to:
     - Contract parameters
     - Function signatures
     - State formats
     - Opcode/byte counts
   - Add inline comments explaining complex logic

2. **Scripts (`scripts/*.ts`)**
   - Update relevant README sections if script behavior changes
   - Keep JSDoc comments current

3. **Tests (`tests/**/*.test.ts`)**
   - Document what each test validates
   - Update test counts in documentation

4. **New Features**
   - Add documentation before marking feature complete
   - Include usage examples where appropriate

## Project Structure

```
contracts/     - CashScript smart contracts (.cash files)
artifacts/     - Compiled contract artifacts (auto-generated)
scripts/       - Deployment and utility scripts
tests/         - Jest test suites
src/sdk/       - TypeScript SDK wrappers for contracts
src/wallet/    - WalletConnect integration
src/coordinator/ - Order matching coordinator server
src/orderbook/ - Orderbook server
components/    - React UI components
pages/         - Next.js pages
```

## CashScript Conventions

- Use `pragma cashscript ^0.12.0;` for all contracts
- Add descriptive comments for all functions
- Use `console.log()` for debugging (removed in production)
- Keep opcodes under 201 for standard transactions
- Use meaningful error messages in `require()` statements

## Key Constants

- **TOKEN_SCALE**: 100,000 raw units = 1 share
- **PRICE_SCALE**: 100,000,000 = $1.00 USD
- **MUSD**: 6 decimals (1,000,000 = 1 MUSD)

## Testing Requirements

- All contracts must have corresponding test files
- Test both success and failure cases
- Use `MockNetworkProvider` for unit tests
- Use chipnet for integration tests

## Git Commit Guidelines

**IMPORTANT: Do NOT commit or push to git unless explicitly instructed by the user.**

When the user requests a commit:
- Reference relevant documentation updates
- Include test results if applicable
- Note any breaking changes

## Development Workflow

1. **Contracts**: After modifying `.cash` files, recompile with `npm run compile`
2. **Frontend**: Changes to `src/wallet/` require browser refresh
3. **Servers**: Restart coordinator/orderbook after server-side changes
