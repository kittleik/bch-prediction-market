# BCH Predict

A decentralized prediction market platform built on Bitcoin Cash using CashTokens and MUSD stablecoin.

## Overview

BCH Predict is a sports-focused prediction market that allows users to trade on the outcomes of live events with low fees, instant settlement, and decentralized trust. The platform leverages Bitcoin Cash's CashTokens functionality to create a fully on-chain prediction market with automated settlement.

## Key Features

### Market Structure
- **Multi-Outcome Markets**: Support for binary (YES/NO) and multi-option markets (e.g., Super Bowl winner with 4+ teams)
- **Grouped Markets**: Related outcomes grouped together (e.g., "Wolves vs Man Utd" with three outcomes: Wolves Win, Draw, Man Utd Win)
- **Sports Categories**: NFL, NBA, Soccer, UFC, Tennis with plans to expand
- **Real-time Odds**: Dynamic probability updates based on trading activity

### Trading Features
- **Central Limit Order Book (CLOB)**: Professional-grade order book showing bids and asks
- **Buy/Sell Interface**: Intuitive trading form with real-time ROI calculations
- **Multiple Order Types**: Support for market and limit orders
- **Zero Fees**: 0.0% introductory trading fees
- **MUSD Settlement**: All trades settled in MUSD stablecoin on Bitcoin Cash

### User Interface
- **Responsive Design**: Optimized for desktop and mobile
- **Dark Theme**: Clean, modern dark interface with BCH green accents
- **Market Discovery**:
  - Category filtering (All, NFL, NBA, Soccer, UFC, Tennis)
  - Sorting options (Top Volume, Newest)
  - Search functionality
- **Interactive Charts**: Historical probability charts with Recharts
- **Market Cards**: Visual probability bars with team/outcome colors

### Market Details
Each market includes:
- **Price Chart**: Historical probability movements
- **Order Book**: Live bids and asks with depth visualization
- **Trading Form**: Integrated buy/sell interface with outcome selector
- **Tabbed Information**:
  - Info: Market description and resolution criteria
  - Activity: Recent trades and market events
  - Comments: Community discussion
  - Holders: Top position holders by outcome

### Wallet Integration
- **Connect Wallet**: Bitcoin Cash wallet connection (mockup ready)
- **Balance Display**: MUSD balance visible in trading interface
- **Portfolio Tracking**: (Planned) Track your positions across markets

## Technology Stack

### Frontend
- **React 19.2.1**: Modern React with functional components and hooks
- **TypeScript 5.8.2**: Full type safety across the application
- **Vite 6.2.0**: Fast build tool and dev server
- **Recharts 3.5.1**: Interactive charts for probability visualization
- **Lucide React**: Modern icon library
- **Tailwind CSS**: Utility-first styling (via custom CSS classes)

### Build & Development
- **Vite Plugin React**: Fast refresh and JSX support
- **TypeScript Strict Mode**: Enhanced type checking

## Project Structure

```
bch-predict/
├── components/
│   ├── Navbar.tsx              # Top navigation with wallet connection
│   ├── MarketCard.tsx          # Market preview cards with probability bars
│   ├── MarketDetail.tsx        # Full market view with chart & trading
│   ├── TradeForm.tsx           # Buy/Sell interface with outcome selector
│   ├── OrderBook.tsx           # Live order book visualization
│   ├── PriceChart.tsx          # Historical probability chart
│   ├── MarketTabs.tsx          # Tabbed content (Info, Activity, etc.)
│   ├── CategoryModal.tsx       # "Why sports?" explanation & voting
│   ├── MarketInfoModal.tsx     # Market rules and resolution criteria
│   └── Button.tsx              # Reusable button component
├── App.tsx                     # Main application component
├── types.ts                    # TypeScript interfaces
├── constants.ts                # Mock market data and static content
├── index.tsx                   # Application entry point
└── index.html                  # HTML template
```

## Data Models

### Market
```typescript
{
  id: string;                   // Unique market identifier
  question: string;             // Market question
  category: string;             // NFL, NBA, Soccer, UFC, Tennis
  subCategory?: string;         // e.g., "Championship", "Premier League"
  volume: number;               // Total volume in MUSD
  endDate: string;              // ISO date string
  probYes: number;              // 0.0 to 1.0
  probNo: number;               // 0.0 to 1.0
  liquidity: number;            // Available liquidity in MUSD
  description: string;          // Resolution criteria

  // Grouping (for multi-outcome events)
  group?: string;               // Links related markets
  groupTitle?: string;          // e.g., "Super Bowl LIX Winner"
  outcomeLabel?: string;        // e.g., "49ers", "Chiefs", "Draw"
  color?: string;               // Team/outcome color (hex)
  sortOrder?: number;           // Display order in tabs
}
```

### Order Book
```typescript
{
  bids: OrderBookEntry[];       // Buy orders
  asks: OrderBookEntry[];       // Sell orders
}

OrderBookEntry {
  price: number;                // Price per share
  amount: number;               // Shares at this price
  total: number;                // Cumulative shares
}
```

## Mock Data

The application currently includes extensive mock data:
- **15 Markets** across 5 sports categories
- **4 Market Groups** (Super Bowl, Soccer match, NBA game, UFC fight, Tennis match)
- **Order Book Data** with realistic bid/ask spreads
- **Historical Chart Data** (30 days of probability movements)
- **Comments, Holders, and Recent Trades**

## Design Philosophy

### Sports-First Approach
BCH Predict intentionally starts with sports markets because:
1. **Reliable Outcomes**: Sports events provide binary, verifiable results
2. **Automated Oracles**: Results can be verified without human intervention
3. **Perfect Testing Ground**: Allows refinement of settlement engine before tackling subjective categories

The platform includes a user education modal explaining this strategy and soliciting votes for future categories (Politics, Crypto Prices, Pop Culture, etc.).

### Multi-Outcome Market Design
Markets are designed to handle:
- **Binary Markets**: Simple YES/NO questions
- **Triple Outcomes**: Sports with draws (Wolves/Draw/Man Utd)
- **Many Options**: Championships with 4+ competitors (Super Bowl with 4+ teams)

The UI adapts automatically:
- **≤3 Options**: Full-width tabs for easy switching
- **>3 Options**: Dropdown selector to save space

### Color System
- **Team Colors**: Authentic colors for recognizable teams (49ers red, Chiefs red, etc.)
- **Neutral Defaults**: Blue/Orange fallback for generic matchups
- **Draw Indicator**: Gray for draw outcomes
- **Market State**: Green for bullish probability, red for bearish

## Getting Started

### Installation
```bash
npm install
```

### Development
```bash
npm run dev
```
Opens development server at `http://localhost:5173`

### Build
```bash
npm run build
```
Generates production-ready build in `dist/`

### Preview Production Build
```bash
npm run preview
```

## Blockchain Integration (Planned)

The mockup is designed to integrate with:
- **CashTokens**: NFTs representing market positions
- **CashScript**: Smart contracts for automated settlement
- **MUSD**: Stablecoin for all trading and settlement
- **Oracles**: Automated data feeds for sports results
- **Bitcoin Cash Network**: All transactions on BCH mainnet

## Future Roadmap

### Phase 1: Sports Markets (Current)
- ✅ UI/UX mockup
- ✅ Market structure design
- ✅ Trading interface
- 🔄 Smart contract development
- 🔄 Oracle integration

### Phase 2: Enhanced Features
- Portfolio dashboard
- Advanced order types (stop-loss, take-profit)
- Market creation tools
- Liquidity provision interface
- Mobile app

### Phase 3: Category Expansion
Based on community voting:
- Politics / Elections
- Crypto Prices
- Pop Culture
- Economics / Fed Rates
- Tech & Science
- Esports

### Phase 4: Advanced Markets
- Combinatorial markets (parlays)
- Long-term markets (season winners)
- Prop bet markets
- Live in-game betting

## UI/UX Highlights

### Responsive Breakpoints
- Mobile: < 768px (stacked layout)
- Tablet: 768px - 1024px (2-column market grid)
- Desktop: > 1024px (3-column market grid, side-by-side trading)

### Accessibility
- Clear visual hierarchy
- High-contrast text (slate on dark background)
- Interactive state indicators (hover, active, disabled)
- Keyboard navigation support

### Performance
- Lazy loading for modals
- Optimized re-renders with React hooks
- Efficient state management
- Fast dev server with Vite HMR

## Market Resolution

Markets resolve based on:
1. **Automated Oracle Feeds**: Sports results from trusted APIs
2. **On-Chain Verification**: Results verified and settled via CashScript
3. **Instant Payout**: Winners receive MUSD automatically
4. **Dispute Resolution**: (Planned) Community governance for edge cases

## Security Considerations

- **Non-custodial**: Users maintain control of funds via wallet connection
- **Smart Contract Audits**: (Planned) Third-party security review
- **Oracle Redundancy**: Multiple data sources for result verification
- **Circuit Breakers**: Automatic pausing for anomalous activity

## Contributing

This is a mockup/prototype project. Contributions welcome for:
- UI/UX improvements
- Additional market templates
- Smart contract development
- Oracle integration
- Testing and QA

## License

MIT License - See LICENSE file for details

## Contact & Links

- **GitHub**: (Add repository link)
- **Docs**: (Add documentation link)
- **Terms**: (Add terms of service)
- **Privacy**: (Add privacy policy)

---

**Built with ⚡ on Bitcoin Cash**

*BCH Predict - Where sports meets decentralized finance*
