

import { Market, OrderBookState, OrderBookBySide, ChartPoint, MultiOutcomeChartPoint, OutcomeSeries, Comment, Holder, Trade, OutcomeType } from './types';

export const MOCK_MARKETS: Market[] = [
  // Super Bowl LIX Group (Multiple Outcomes)
  {
    id: 'mkt_sb_49ers',
    question: "Super Bowl LIX Winner: 49ers?",
    category: "NFL",
    subCategory: "Championship",
    volume: 1200000, 
    endDate: "2025-02-09",
    probYes: 0.35, 
    probNo: 0.65,
    liquidity: 450000,
    description: "Resolves to YES if the San Francisco 49ers win Super Bowl LIX.",
    group: 'sb_lix_winner',
    groupTitle: 'Super Bowl LIX Winner',
    outcomeLabel: "SF 49ers",
    color: '#AA0000'
  },
  {
    id: 'mkt_sb_chiefs',
    question: "Super Bowl LIX Winner: Chiefs?",
    category: "NFL",
    subCategory: "Championship",
    volume: 980000, 
    endDate: "2025-02-09",
    probYes: 0.28, 
    probNo: 0.72,
    liquidity: 350000,
    description: "Resolves to YES if the Kansas City Chiefs win Super Bowl LIX.",
    group: 'sb_lix_winner',
    groupTitle: 'Super Bowl LIX Winner',
    outcomeLabel: "KC Chiefs",
    color: '#E31837'
  },
  {
    id: 'mkt_sb_ravens',
    question: "Super Bowl LIX Winner: Ravens?",
    category: "NFL",
    subCategory: "Championship",
    volume: 650000, 
    endDate: "2025-02-09",
    probYes: 0.20, 
    probNo: 0.80,
    liquidity: 200000,
    description: "Resolves to YES if the Baltimore Ravens win Super Bowl LIX.",
    group: 'sb_lix_winner',
    groupTitle: 'Super Bowl LIX Winner',
    outcomeLabel: "Ravens",
    color: '#9461FB'
  },
  {
    id: 'mkt_sb_lions',
    question: "Super Bowl LIX Winner: Lions?",
    category: "NFL",
    subCategory: "Championship",
    volume: 450000, 
    endDate: "2025-02-09",
    probYes: 0.12, 
    probNo: 0.88,
    liquidity: 150000,
    description: "Resolves to YES if the Detroit Lions win Super Bowl LIX.",
    group: 'sb_lix_winner',
    groupTitle: 'Super Bowl LIX Winner',
    outcomeLabel: "Lions",
    color: '#0076B6'
  },

  // Wolves vs Man Utd Group
  {
    id: 'mkt_wolves_win',
    question: "Wolverhampton vs Man Utd: Wolves Win?",
    category: "Football",
    subCategory: "Premier League",
    volume: 150000,
    endDate: "2024-02-01",
    probYes: 0.31,
    probNo: 0.69,
    liquidity: 45000,
    description: "Resolves to YES if Wolverhampton Wanderers win the match.",
    group: 'wolves_manutd_2024',
    groupTitle: 'Wolverhampton vs Man Utd',
    outcomeLabel: 'Wolves',
    color: '#FDB913', // Wolves Gold
    sortOrder: 1
  },
  {
    id: 'mkt_wolves_draw',
    question: "Wolverhampton vs Man Utd: Match Draw?",
    category: "Football",
    subCategory: "Premier League",
    volume: 85000,
    endDate: "2024-02-01",
    probYes: 0.26,
    probNo: 0.74,
    liquidity: 30000,
    description: "Resolves to YES if the match ends in a Draw.",
    group: 'wolves_manutd_2024',
    groupTitle: 'Wolverhampton vs Man Utd',
    outcomeLabel: 'Draw',
    color: '#64748b', // Slate 500
    sortOrder: 2
  },
  {
    id: 'mkt_wolves_manu',
    question: "Wolverhampton vs Man Utd: Man Utd Win?",
    category: "Football",
    subCategory: "Premier League",
    volume: 210000,
    endDate: "2024-02-01",
    probYes: 0.43,
    probNo: 0.57,
    liquidity: 60000,
    description: "Resolves to YES if Manchester United wins the match.",
    group: 'wolves_manutd_2024',
    groupTitle: 'Wolverhampton vs Man Utd',
    outcomeLabel: 'Man Utd',
    color: '#DA291C', // Man Utd Red
    sortOrder: 3
  },
  // Lakers vs Warriors Group (No Draw)
  {
    id: 'mkt_lakers_win',
    question: "Lakers vs Warriors: Lakers Win?",
    category: "NBA",
    volume: 125000,
    endDate: "2024-03-18",
    probYes: 0.62,
    probNo: 0.38,
    liquidity: 45000,
    description: "Resolves to YES if the Los Angeles Lakers win.",
    group: 'lakers_warriors_2024',
    groupTitle: 'Lakers vs Warriors',
    outcomeLabel: 'Lakers',
    color: '#552583', // Lakers Purple
    sortOrder: 1
  },
  {
    id: 'mkt_warriors_win',
    question: "Lakers vs Warriors: Warriors Win?",
    category: "NBA",
    volume: 125000,
    endDate: "2024-03-18",
    probYes: 0.38,
    probNo: 0.62,
    liquidity: 45000,
    description: "Resolves to YES if the Golden State Warriors win.",
    group: 'lakers_warriors_2024',
    groupTitle: 'Lakers vs Warriors',
    outcomeLabel: 'Warriors',
    color: '#1D428A', // Warriors Blue
    sortOrder: 2
  },
  // UFC 300 Group (Neutral Colors + Draw)
  {
    id: 'mkt_pereira_win',
    question: "UFC 300: Pereira Win?",
    category: "UFC",
    subCategory: "Light Heavyweight",
    volume: 350000,
    endDate: "2024-04-13",
    probYes: 0.54,
    probNo: 0.46,
    liquidity: 120000,
    description: "Resolves to YES if Alex Pereira defeats Jamahal Hill.",
    group: 'ufc_300_pereira_hill',
    groupTitle: 'UFC 300: Pereira vs Hill',
    outcomeLabel: 'Pereira',
    color: '#3B82F6', // Blue
    sortOrder: 1
  },
  {
    id: 'mkt_ufc_draw',
    question: "UFC 300: Draw?",
    category: "UFC",
    subCategory: "Light Heavyweight",
    volume: 15000,
    endDate: "2024-04-13",
    probYes: 0.08,
    probNo: 0.92,
    liquidity: 5000,
    description: "Resolves to YES if the fight ends in a draw.",
    group: 'ufc_300_pereira_hill',
    groupTitle: 'UFC 300: Pereira vs Hill',
    outcomeLabel: 'Draw',
    color: '#64748b', // Slate Gray
    sortOrder: 2
  },
  {
    id: 'mkt_hill_win',
    question: "UFC 300: Hill Win?",
    category: "UFC",
    subCategory: "Light Heavyweight",
    volume: 200000,
    endDate: "2024-04-13",
    probYes: 0.38,
    probNo: 0.62,
    liquidity: 60000,
    description: "Resolves to YES if Jamahal Hill defeats Alex Pereira.",
    group: 'ufc_300_pereira_hill',
    groupTitle: 'UFC 300: Pereira vs Hill',
    outcomeLabel: 'Hill',
    color: '#F59E0B', // Orange
    sortOrder: 3
  },
  {
    id: 'mkt_5',
    question: "Will LeBron James score 30+ points?",
    category: "NBA",
    subCategory: "Player Props",
    volume: 45000,
    endDate: "2024-03-18",
    probYes: 0.35,
    probNo: 0.65,
    liquidity: 12000,
    description: "Resolves to YES if LeBron James scores 30 or more points in his next game. Points from overtime are included."
  },
  // Tennis Group (Alcaraz vs Sinner) - Neutral Colors (using fallback logic)
  {
    id: 'mkt_alcaraz_win',
    question: "Alcaraz vs Sinner: Alcaraz Win?",
    category: "Tennis",
    subCategory: "ATP",
    volume: 95000,
    endDate: "2024-03-17",
    probYes: 0.52, 
    probNo: 0.48, 
    liquidity: 35000,
    description: "Resolves to YES if Carlos Alcaraz wins the match.",
    group: 'tennis_alcaraz_sinner',
    groupTitle: 'Alcaraz vs Sinner: Indian Wells Final',
    outcomeLabel: "Alcaraz",
    color: '#3B82F6', // Blue (default)
    sortOrder: 1
  },
  {
    id: 'mkt_sinner_win',
    question: "Alcaraz vs Sinner: Sinner Win?",
    category: "Tennis",
    subCategory: "ATP",
    volume: 85000,
    endDate: "2024-03-17",
    probYes: 0.48, 
    probNo: 0.52, 
    liquidity: 30000,
    description: "Resolves to YES if Jannik Sinner wins the match.",
    group: 'tennis_alcaraz_sinner',
    groupTitle: 'Alcaraz vs Sinner: Indian Wells Final',
    outcomeLabel: "Sinner",
    color: '#F59E0B', // Orange (default)
    sortOrder: 2
  }
];

// Mock Order Book Data (Central Limit Order Book simulation)
// Per-market, per-side order books for realistic YES/NO trading
export const MOCK_ORDERBOOKS: Record<string, OrderBookBySide> = {
  // Super Bowl - 49ers
  'mkt_sb_49ers': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.38, amount: 8500, total: 45000 },
        { price: 0.37, amount: 12000, total: 36500 },
        { price: 0.36, amount: 15000, total: 24500 },
        { price: 0.35, amount: 9500, total: 9500 },
      ],
      bids: [
        { price: 0.34, amount: 11000, total: 11000 },
        { price: 0.33, amount: 18000, total: 29000 },
        { price: 0.32, amount: 22000, total: 51000 },
        { price: 0.31, amount: 25000, total: 76000 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.68, amount: 9200, total: 38000 },
        { price: 0.67, amount: 11500, total: 28800 },
        { price: 0.66, amount: 10000, total: 17300 },
        { price: 0.65, amount: 7300, total: 7300 },
      ],
      bids: [
        { price: 0.64, amount: 8500, total: 8500 },
        { price: 0.63, amount: 14000, total: 22500 },
        { price: 0.62, amount: 19000, total: 41500 },
        { price: 0.61, amount: 23000, total: 64500 },
      ]
    }
  },
  // Super Bowl - Chiefs
  'mkt_sb_chiefs': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.31, amount: 6000, total: 28000 },
        { price: 0.30, amount: 9000, total: 22000 },
        { price: 0.29, amount: 8000, total: 13000 },
        { price: 0.28, amount: 5000, total: 5000 },
      ],
      bids: [
        { price: 0.27, amount: 7500, total: 7500 },
        { price: 0.26, amount: 12000, total: 19500 },
        { price: 0.25, amount: 15000, total: 34500 },
        { price: 0.24, amount: 20000, total: 54500 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.75, amount: 5500, total: 22000 },
        { price: 0.74, amount: 7200, total: 16500 },
        { price: 0.73, amount: 6000, total: 9300 },
        { price: 0.72, amount: 3300, total: 3300 },
      ],
      bids: [
        { price: 0.71, amount: 6200, total: 6200 },
        { price: 0.70, amount: 9500, total: 15700 },
        { price: 0.69, amount: 12000, total: 27700 },
        { price: 0.68, amount: 15500, total: 43200 },
      ]
    }
  },
  // Super Bowl - Ravens
  'mkt_sb_ravens': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.23, amount: 4000, total: 16000 },
        { price: 0.22, amount: 5500, total: 12000 },
        { price: 0.21, amount: 4500, total: 6500 },
        { price: 0.20, amount: 2000, total: 2000 },
      ],
      bids: [
        { price: 0.19, amount: 3500, total: 3500 },
        { price: 0.18, amount: 6000, total: 9500 },
        { price: 0.17, amount: 8000, total: 17500 },
        { price: 0.16, amount: 10000, total: 27500 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.83, amount: 3200, total: 12800 },
        { price: 0.82, amount: 4400, total: 9600 },
        { price: 0.81, amount: 3500, total: 5200 },
        { price: 0.80, amount: 1700, total: 1700 },
      ],
      bids: [
        { price: 0.79, amount: 2800, total: 2800 },
        { price: 0.78, amount: 4800, total: 7600 },
        { price: 0.77, amount: 6500, total: 14100 },
        { price: 0.76, amount: 8200, total: 22300 },
      ]
    }
  },
  // Super Bowl - Lions
  'mkt_sb_lions': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.15, amount: 2500, total: 9500 },
        { price: 0.14, amount: 3000, total: 7000 },
        { price: 0.13, amount: 2500, total: 4000 },
        { price: 0.12, amount: 1500, total: 1500 },
      ],
      bids: [
        { price: 0.11, amount: 2000, total: 2000 },
        { price: 0.10, amount: 4000, total: 6000 },
        { price: 0.09, amount: 5000, total: 11000 },
        { price: 0.08, amount: 6000, total: 17000 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.91, amount: 2100, total: 8400 },
        { price: 0.90, amount: 2600, total: 6300 },
        { price: 0.89, amount: 2200, total: 3700 },
        { price: 0.88, amount: 1500, total: 1500 },
      ],
      bids: [
        { price: 0.87, amount: 1800, total: 1800 },
        { price: 0.86, amount: 3500, total: 5300 },
        { price: 0.85, amount: 4200, total: 9500 },
        { price: 0.84, amount: 5100, total: 14600 },
      ]
    }
  },
  // Wolves vs Man Utd - Wolves Win
  'mkt_wolves_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.34, amount: 2200, total: 8800 },
        { price: 0.33, amount: 2800, total: 6600 },
        { price: 0.32, amount: 2500, total: 3800 },
        { price: 0.31, amount: 1300, total: 1300 },
      ],
      bids: [
        { price: 0.30, amount: 1800, total: 1800 },
        { price: 0.29, amount: 3200, total: 5000 },
        { price: 0.28, amount: 4100, total: 9100 },
        { price: 0.27, amount: 5500, total: 14600 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.72, amount: 1900, total: 7600 },
        { price: 0.71, amount: 2400, total: 5700 },
        { price: 0.70, amount: 2100, total: 3300 },
        { price: 0.69, amount: 1200, total: 1200 },
      ],
      bids: [
        { price: 0.68, amount: 1600, total: 1600 },
        { price: 0.67, amount: 2700, total: 4300 },
        { price: 0.66, amount: 3500, total: 7800 },
        { price: 0.65, amount: 4600, total: 12400 },
      ]
    }
  },
  // Wolves vs Man Utd - Draw
  'mkt_wolves_draw': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.29, amount: 1500, total: 5500 },
        { price: 0.28, amount: 1800, total: 4000 },
        { price: 0.27, amount: 1400, total: 2200 },
        { price: 0.26, amount: 800, total: 800 },
      ],
      bids: [
        { price: 0.25, amount: 1200, total: 1200 },
        { price: 0.24, amount: 2000, total: 3200 },
        { price: 0.23, amount: 2500, total: 5700 },
        { price: 0.22, amount: 3000, total: 8700 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.77, amount: 1300, total: 4800 },
        { price: 0.76, amount: 1500, total: 3500 },
        { price: 0.75, amount: 1200, total: 2000 },
        { price: 0.74, amount: 800, total: 800 },
      ],
      bids: [
        { price: 0.73, amount: 1100, total: 1100 },
        { price: 0.72, amount: 1700, total: 2800 },
        { price: 0.71, amount: 2100, total: 4900 },
        { price: 0.70, amount: 2600, total: 7500 },
      ]
    }
  },
  // Wolves vs Man Utd - Man Utd Win
  'mkt_wolves_manu': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.46, amount: 3500, total: 14500 },
        { price: 0.45, amount: 4200, total: 11000 },
        { price: 0.44, amount: 3800, total: 6800 },
        { price: 0.43, amount: 3000, total: 3000 },
      ],
      bids: [
        { price: 0.42, amount: 2800, total: 2800 },
        { price: 0.41, amount: 4500, total: 7300 },
        { price: 0.40, amount: 5200, total: 12500 },
        { price: 0.39, amount: 6000, total: 18500 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.60, amount: 3000, total: 12000 },
        { price: 0.59, amount: 3600, total: 9000 },
        { price: 0.58, amount: 3200, total: 5400 },
        { price: 0.57, amount: 2200, total: 2200 },
      ],
      bids: [
        { price: 0.56, amount: 2400, total: 2400 },
        { price: 0.55, amount: 3800, total: 6200 },
        { price: 0.54, amount: 4400, total: 10600 },
        { price: 0.53, amount: 5100, total: 15700 },
      ]
    }
  },
  // Lakers vs Warriors - Lakers Win
  'mkt_lakers_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.65, amount: 1800, total: 7200 },
        { price: 0.64, amount: 2200, total: 5400 },
        { price: 0.63, amount: 2000, total: 3200 },
        { price: 0.62, amount: 1200, total: 1200 },
      ],
      bids: [
        { price: 0.61, amount: 1500, total: 1500 },
        { price: 0.60, amount: 2800, total: 4300 },
        { price: 0.59, amount: 3200, total: 7500 },
        { price: 0.58, amount: 4000, total: 11500 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.41, amount: 1500, total: 6000 },
        { price: 0.40, amount: 1900, total: 4500 },
        { price: 0.39, amount: 1700, total: 2600 },
        { price: 0.38, amount: 900, total: 900 },
      ],
      bids: [
        { price: 0.37, amount: 1200, total: 1200 },
        { price: 0.36, amount: 2300, total: 3500 },
        { price: 0.35, amount: 2700, total: 6200 },
        { price: 0.34, amount: 3400, total: 9600 },
      ]
    }
  },
  // Lakers vs Warriors - Warriors Win
  'mkt_warriors_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.41, amount: 1400, total: 5600 },
        { price: 0.40, amount: 1800, total: 4200 },
        { price: 0.39, amount: 1500, total: 2400 },
        { price: 0.38, amount: 900, total: 900 },
      ],
      bids: [
        { price: 0.37, amount: 1100, total: 1100 },
        { price: 0.36, amount: 2000, total: 3100 },
        { price: 0.35, amount: 2600, total: 5700 },
        { price: 0.34, amount: 3200, total: 8900 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.65, amount: 1200, total: 4800 },
        { price: 0.64, amount: 1500, total: 3600 },
        { price: 0.63, amount: 1300, total: 2100 },
        { price: 0.62, amount: 800, total: 800 },
      ],
      bids: [
        { price: 0.61, amount: 1000, total: 1000 },
        { price: 0.60, amount: 1700, total: 2700 },
        { price: 0.59, amount: 2200, total: 4900 },
        { price: 0.58, amount: 2700, total: 7600 },
      ]
    }
  },
  // UFC 300 - Pereira Win
  'mkt_pereira_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.57, amount: 4500, total: 18000 },
        { price: 0.56, amount: 5800, total: 13500 },
        { price: 0.55, amount: 4500, total: 7700 },
        { price: 0.54, amount: 3200, total: 3200 },
      ],
      bids: [
        { price: 0.53, amount: 3800, total: 3800 },
        { price: 0.52, amount: 5500, total: 9300 },
        { price: 0.51, amount: 6200, total: 15500 },
        { price: 0.50, amount: 7500, total: 23000 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.49, amount: 3800, total: 15200 },
        { price: 0.48, amount: 4900, total: 11400 },
        { price: 0.47, amount: 3800, total: 6500 },
        { price: 0.46, amount: 2700, total: 2700 },
      ],
      bids: [
        { price: 0.45, amount: 3200, total: 3200 },
        { price: 0.44, amount: 4600, total: 7800 },
        { price: 0.43, amount: 5300, total: 13100 },
        { price: 0.42, amount: 6400, total: 19500 },
      ]
    }
  },
  // UFC 300 - Draw
  'mkt_ufc_draw': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.11, amount: 500, total: 1800 },
        { price: 0.10, amount: 600, total: 1300 },
        { price: 0.09, amount: 450, total: 700 },
        { price: 0.08, amount: 250, total: 250 },
      ],
      bids: [
        { price: 0.07, amount: 300, total: 300 },
        { price: 0.06, amount: 550, total: 850 },
        { price: 0.05, amount: 700, total: 1550 },
        { price: 0.04, amount: 900, total: 2450 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.95, amount: 400, total: 1500 },
        { price: 0.94, amount: 500, total: 1100 },
        { price: 0.93, amount: 380, total: 600 },
        { price: 0.92, amount: 220, total: 220 },
      ],
      bids: [
        { price: 0.91, amount: 280, total: 280 },
        { price: 0.90, amount: 470, total: 750 },
        { price: 0.89, amount: 600, total: 1350 },
        { price: 0.88, amount: 780, total: 2130 },
      ]
    }
  },
  // UFC 300 - Hill Win
  'mkt_hill_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.41, amount: 3200, total: 12800 },
        { price: 0.40, amount: 4100, total: 9600 },
        { price: 0.39, amount: 3500, total: 5500 },
        { price: 0.38, amount: 2000, total: 2000 },
      ],
      bids: [
        { price: 0.37, amount: 2500, total: 2500 },
        { price: 0.36, amount: 3800, total: 6300 },
        { price: 0.35, amount: 4500, total: 10800 },
        { price: 0.34, amount: 5200, total: 16000 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.65, amount: 2700, total: 10800 },
        { price: 0.64, amount: 3500, total: 8100 },
        { price: 0.63, amount: 3000, total: 4600 },
        { price: 0.62, amount: 1600, total: 1600 },
      ],
      bids: [
        { price: 0.61, amount: 2100, total: 2100 },
        { price: 0.60, amount: 3200, total: 5300 },
        { price: 0.59, amount: 3800, total: 9100 },
        { price: 0.58, amount: 4400, total: 13500 },
      ]
    }
  },
  // LeBron 30+ Points
  'mkt_5': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.38, amount: 800, total: 3200 },
        { price: 0.37, amount: 1000, total: 2400 },
        { price: 0.36, amount: 900, total: 1400 },
        { price: 0.35, amount: 500, total: 500 },
      ],
      bids: [
        { price: 0.34, amount: 600, total: 600 },
        { price: 0.33, amount: 1100, total: 1700 },
        { price: 0.32, amount: 1400, total: 3100 },
        { price: 0.31, amount: 1800, total: 4900 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.68, amount: 700, total: 2800 },
        { price: 0.67, amount: 850, total: 2100 },
        { price: 0.66, amount: 750, total: 1250 },
        { price: 0.65, amount: 500, total: 500 },
      ],
      bids: [
        { price: 0.64, amount: 550, total: 550 },
        { price: 0.63, amount: 950, total: 1500 },
        { price: 0.62, amount: 1200, total: 2700 },
        { price: 0.61, amount: 1550, total: 4250 },
      ]
    }
  },
  // Tennis - Alcaraz Win
  'mkt_alcaraz_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.55, amount: 1600, total: 6400 },
        { price: 0.54, amount: 2000, total: 4800 },
        { price: 0.53, amount: 1700, total: 2800 },
        { price: 0.52, amount: 1100, total: 1100 },
      ],
      bids: [
        { price: 0.51, amount: 1300, total: 1300 },
        { price: 0.50, amount: 2200, total: 3500 },
        { price: 0.49, amount: 2800, total: 6300 },
        { price: 0.48, amount: 3400, total: 9700 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.51, amount: 1400, total: 5600 },
        { price: 0.50, amount: 1700, total: 4200 },
        { price: 0.49, amount: 1500, total: 2500 },
        { price: 0.48, amount: 1000, total: 1000 },
      ],
      bids: [
        { price: 0.47, amount: 1100, total: 1100 },
        { price: 0.46, amount: 1900, total: 3000 },
        { price: 0.45, amount: 2400, total: 5400 },
        { price: 0.44, amount: 2900, total: 8300 },
      ]
    }
  },
  // Tennis - Sinner Win
  'mkt_sinner_win': {
    [OutcomeType.YES]: {
      asks: [
        { price: 0.51, amount: 1400, total: 5600 },
        { price: 0.50, amount: 1800, total: 4200 },
        { price: 0.49, amount: 1500, total: 2400 },
        { price: 0.48, amount: 900, total: 900 },
      ],
      bids: [
        { price: 0.47, amount: 1100, total: 1100 },
        { price: 0.46, amount: 1900, total: 3000 },
        { price: 0.45, amount: 2400, total: 5400 },
        { price: 0.44, amount: 3000, total: 8400 },
      ]
    },
    [OutcomeType.NO]: {
      asks: [
        { price: 0.55, amount: 1200, total: 4800 },
        { price: 0.54, amount: 1500, total: 3600 },
        { price: 0.53, amount: 1300, total: 2100 },
        { price: 0.52, amount: 800, total: 800 },
      ],
      bids: [
        { price: 0.51, amount: 1000, total: 1000 },
        { price: 0.50, amount: 1600, total: 2600 },
        { price: 0.49, amount: 2100, total: 4700 },
        { price: 0.48, amount: 2600, total: 7300 },
      ]
    }
  },
};

// Legacy fallback for any market not in the per-market data
export const MOCK_ORDERBOOK: OrderBookBySide = {
  [OutcomeType.YES]: {
    asks: [
      { price: 0.69, amount: 1200, total: 5000 },
      { price: 0.68, amount: 500, total: 3800 },
      { price: 0.67, amount: 2500, total: 3300 },
      { price: 0.66, amount: 800, total: 800 },
    ],
    bids: [
      { price: 0.64, amount: 1500, total: 1500 },
      { price: 0.63, amount: 3000, total: 4500 },
      { price: 0.62, amount: 1200, total: 5700 },
      { price: 0.60, amount: 5000, total: 10700 },
    ]
  },
  [OutcomeType.NO]: {
    asks: [
      { price: 0.39, amount: 1000, total: 4200 },
      { price: 0.38, amount: 400, total: 3200 },
      { price: 0.37, amount: 2100, total: 2800 },
      { price: 0.36, amount: 700, total: 700 },
    ],
    bids: [
      { price: 0.34, amount: 1300, total: 1300 },
      { price: 0.33, amount: 2600, total: 3900 },
      { price: 0.32, amount: 1000, total: 4900 },
      { price: 0.30, amount: 4300, total: 9200 },
    ]
  }
};

// Helper to get orderbook for a market and side
export const getOrderBook = (marketId: string, side: OutcomeType = OutcomeType.YES): OrderBookState => {
  const marketOrderBook = MOCK_ORDERBOOKS[marketId] || MOCK_ORDERBOOK;
  return marketOrderBook[side];
};

// Mock Historical Data for Charts (Legacy single-outcome)
export const MOCK_HISTORY: ChartPoint[] = Array.from({ length: 30 }, (_, i) => ({
  date: `Day ${i + 1}`,
  prob: 0.4 + Math.random() * 0.4 // Random walk between 0.4 and 0.8
}));

// Helper to generate smooth probability curves that sum to ~1.0 for multi-outcome markets
const generateMultiOutcomeHistory = (
  outcomes: { id: string; startProb: number; volatility: number }[],
  days: number = 30
): MultiOutcomeChartPoint[] => {
  const data: MultiOutcomeChartPoint[] = [];
  const currentProbs = outcomes.map(o => o.startProb);
  
  for (let i = 0; i < days; i++) {
    const point: MultiOutcomeChartPoint = { date: `Day ${i + 1}` };
    
    // Add some random walk to each probability
    outcomes.forEach((outcome, idx) => {
      const change = (Math.random() - 0.5) * outcome.volatility;
      currentProbs[idx] = Math.max(0.05, Math.min(0.9, currentProbs[idx] + change));
    });
    
    // Normalize so probabilities sum to 1
    const total = currentProbs.reduce((sum, p) => sum + p, 0);
    outcomes.forEach((outcome, idx) => {
      point[outcome.id] = currentProbs[idx] / total;
    });
    
    data.push(point);
  }
  return data;
};

// Multi-outcome history data by market group
export const MOCK_MULTI_HISTORY: Record<string, { data: MultiOutcomeChartPoint[]; series: OutcomeSeries[] }> = {
  // Super Bowl LIX - colors match market data
  'sb_lix_winner': {
    data: generateMultiOutcomeHistory([
      { id: '49ers', startProb: 0.35, volatility: 0.04 },
      { id: 'chiefs', startProb: 0.28, volatility: 0.04 },
      { id: 'ravens', startProb: 0.20, volatility: 0.03 },
      { id: 'lions', startProb: 0.17, volatility: 0.03 },
    ], 30),
    series: [
      { id: '49ers', label: 'SF 49ers', color: '#AA0000' },
      { id: 'chiefs', label: 'KC Chiefs', color: '#E31837' },
      { id: 'ravens', label: 'Ravens', color: '#9461FB' },
      { id: 'lions', label: 'Lions', color: '#0076B6' },
    ]
  },
  // Wolves vs Man Utd - colors match market data
  'wolves_manutd_2024': {
    data: generateMultiOutcomeHistory([
      { id: 'wolves', startProb: 0.31, volatility: 0.05 },
      { id: 'draw', startProb: 0.26, volatility: 0.03 },
      { id: 'manutd', startProb: 0.43, volatility: 0.05 },
    ], 30),
    series: [
      { id: 'wolves', label: 'Wolves', color: '#FDB913' },
      { id: 'draw', label: 'Draw', color: '#64748b' },
      { id: 'manutd', label: 'Man Utd', color: '#DA291C' },
    ]
  },
  // Lakers vs Warriors - colors match market data
  'lakers_warriors_2024': {
    data: generateMultiOutcomeHistory([
      { id: 'lakers', startProb: 0.62, volatility: 0.06 },
      { id: 'warriors', startProb: 0.38, volatility: 0.06 },
    ], 30),
    series: [
      { id: 'lakers', label: 'Lakers', color: '#552583' },
      { id: 'warriors', label: 'Warriors', color: '#1D428A' },
    ]
  },
  // UFC 300 - colors match market data
  'ufc_300_pereira_hill': {
    data: generateMultiOutcomeHistory([
      { id: 'pereira', startProb: 0.54, volatility: 0.05 },
      { id: 'draw', startProb: 0.08, volatility: 0.02 },
      { id: 'hill', startProb: 0.38, volatility: 0.05 },
    ], 30),
    series: [
      { id: 'pereira', label: 'Pereira', color: '#3B82F6' },
      { id: 'draw', label: 'Draw', color: '#64748b' },
      { id: 'hill', label: 'Hill', color: '#F59E0B' },
    ]
  },
  // Alcaraz vs Sinner - using appropriate tennis colors
  'tennis_alcaraz_sinner': {
    data: generateMultiOutcomeHistory([
      { id: 'alcaraz', startProb: 0.52, volatility: 0.06 },
      { id: 'sinner', startProb: 0.48, volatility: 0.06 },
    ], 30),
    series: [
      { id: 'alcaraz', label: 'Alcaraz', color: '#3B82F6' },
      { id: 'sinner', label: 'Sinner', color: '#F59E0B' },
    ]
  },
  // Single market: LeBron 30+ points (YES/NO as outcomes)
  'group_mkt_5': {
    data: generateMultiOutcomeHistory([
      { id: 'yes', startProb: 0.35, volatility: 0.05 },
      { id: 'no', startProb: 0.65, volatility: 0.05 },
    ], 30),
    series: [
      { id: 'yes', label: 'YES', color: '#10B981' },
      { id: 'no', label: 'NO', color: '#EF4444' },
    ]
  },
};

// Default YES/NO chart for single-market bets without specific history
const DEFAULT_YES_NO_HISTORY = {
  data: generateMultiOutcomeHistory([
    { id: 'yes', startProb: 0.50, volatility: 0.05 },
    { id: 'no', startProb: 0.50, volatility: 0.05 },
  ], 30),
  series: [
    { id: 'yes', label: 'YES', color: '#10B981' },
    { id: 'no', label: 'NO', color: '#EF4444' },
  ]
};

// Helper to get multi-outcome history by group ID
export const getMultiOutcomeHistory = (groupId: string) => {
  return MOCK_MULTI_HISTORY[groupId] || DEFAULT_YES_NO_HISTORY;
};

// Mock Comments
export const MOCK_COMMENTS: Comment[] = [
  { id: '1', user: 'SportsFan99', text: 'Chiefs defense is underrated, taking NO here.', timeAgo: '2h', likes: 12 },
  { id: '2', user: 'ParlayKing', text: 'The volume on this match is insane!', timeAgo: '4h', likes: 45 },
  { id: '3', user: 'VegasInsider', text: 'Odds are mispriced, value is on YES.', timeAgo: '5h', likes: 8 },
  { id: '4', user: 'HedgeFund', text: 'Just hedged my futures bet.', timeAgo: '1d', likes: 21 },
];

// Mock Holders (Unified list with market IDs)
export const MOCK_HOLDERS: Holder[] = [
  // ===== Super Bowl - 49ers =====
  { user: 'JoeMontana', shares: 500000, side: OutcomeType.YES, marketId: 'mkt_sb_49ers' },
  { user: 'BayAreaBets', shares: 385000, side: OutcomeType.YES, marketId: 'mkt_sb_49ers' },
  { user: 'NinerNation', shares: 275000, side: OutcomeType.YES, marketId: 'mkt_sb_49ers' },
  { user: 'GoldenGate', shares: 195000, side: OutcomeType.YES, marketId: 'mkt_sb_49ers' },
  { user: 'PatsFan', shares: 320000, side: OutcomeType.NO, marketId: 'mkt_sb_49ers' },
  { user: 'NFLContrarian', shares: 180000, side: OutcomeType.NO, marketId: 'mkt_sb_49ers' },
  
  // ===== Super Bowl - Chiefs =====
  { user: 'MahomesMagic', shares: 420000, side: OutcomeType.YES, marketId: 'mkt_sb_chiefs' },
  { user: 'KCRoyalty', shares: 310000, side: OutcomeType.YES, marketId: 'mkt_sb_chiefs' },
  { user: 'Swiftie', shares: 225000, side: OutcomeType.YES, marketId: 'mkt_sb_chiefs' },
  { user: 'TravisFan', shares: 165000, side: OutcomeType.YES, marketId: 'mkt_sb_chiefs' },
  { user: 'BillsMafia', shares: 285000, side: OutcomeType.NO, marketId: 'mkt_sb_chiefs' },
  { user: 'ChiefsHater', shares: 145000, side: OutcomeType.NO, marketId: 'mkt_sb_chiefs' },
  
  // ===== Super Bowl - Ravens =====
  { user: 'LamarAction', shares: 150000, side: OutcomeType.YES, marketId: 'mkt_sb_ravens' },
  { user: 'BaltimoreStrong', shares: 118000, side: OutcomeType.YES, marketId: 'mkt_sb_ravens' },
  { user: 'PurplePride', shares: 85000, side: OutcomeType.YES, marketId: 'mkt_sb_ravens' },
  { user: 'RavensMVP', shares: 62000, side: OutcomeType.YES, marketId: 'mkt_sb_ravens' },
  { user: 'SteelersNation', shares: 95000, side: OutcomeType.NO, marketId: 'mkt_sb_ravens' },
  { user: 'AFCNorth', shares: 55000, side: OutcomeType.NO, marketId: 'mkt_sb_ravens' },
  
  // ===== Super Bowl - Lions =====
  { user: 'MotorCity', shares: 80000, side: OutcomeType.YES, marketId: 'mkt_sb_lions' },
  { user: 'DetroitHustle', shares: 65000, side: OutcomeType.YES, marketId: 'mkt_sb_lions' },
  { user: 'LionKing23', shares: 48000, side: OutcomeType.YES, marketId: 'mkt_sb_lions' },
  { user: 'Honolulu', shares: 35000, side: OutcomeType.YES, marketId: 'mkt_sb_lions' },
  { user: 'PackersGang', shares: 72000, side: OutcomeType.NO, marketId: 'mkt_sb_lions' },
  { user: 'NFCNDoubter', shares: 42000, side: OutcomeType.NO, marketId: 'mkt_sb_lions' },

  // ===== Wolves vs Man Utd - Wolves =====
  { user: 'goingsocial', shares: 148661, side: OutcomeType.YES, marketId: 'mkt_wolves_win' },
  { user: 'WHAEL', shares: 121351, side: OutcomeType.YES, marketId: 'mkt_wolves_win' },
  { user: 'WolvesForever', shares: 89000, side: OutcomeType.YES, marketId: 'mkt_wolves_win' },
  { user: 'GoldAndBlack', shares: 67500, side: OutcomeType.YES, marketId: 'mkt_wolves_win' },
  { user: 'EscalateFund', shares: 42792, side: OutcomeType.NO, marketId: 'mkt_wolves_win' },
  { user: 'BigSixBeliever', shares: 35000, side: OutcomeType.NO, marketId: 'mkt_wolves_win' },
  
  // ===== Wolves vs Man Utd - Draw =====
  { user: 'Andronicos', shares: 37109, side: OutcomeType.YES, marketId: 'mkt_wolves_draw' },
  { user: 'DrawMaster', shares: 28500, side: OutcomeType.YES, marketId: 'mkt_wolves_draw' },
  { user: 'SafePlay', shares: 19800, side: OutcomeType.YES, marketId: 'mkt_wolves_draw' },
  { user: 'Haskronn', shares: 18124, side: OutcomeType.NO, marketId: 'mkt_wolves_draw' },
  { user: 'HighRiskRick', shares: 12500, side: OutcomeType.NO, marketId: 'mkt_wolves_draw' },
  
  // ===== Wolves vs Man Utd - Man Utd =====
  { user: 'polywog', shares: 97605, side: OutcomeType.YES, marketId: 'mkt_wolves_manu' },
  { user: 'TeamGG', shares: 93000, side: OutcomeType.YES, marketId: 'mkt_wolves_manu' },
  { user: 'RedDevils', shares: 78000, side: OutcomeType.YES, marketId: 'mkt_wolves_manu' },
  { user: 'OldTrafford', shares: 55000, side: OutcomeType.YES, marketId: 'mkt_wolves_manu' },
  { user: 'dumbass2', shares: 38971, side: OutcomeType.NO, marketId: 'mkt_wolves_manu' },
  { user: 'TopSixSkeptic', shares: 29000, side: OutcomeType.NO, marketId: 'mkt_wolves_manu' },

  // ===== Lakers vs Warriors - Lakers =====
  { user: 'KingJames', shares: 25000, side: OutcomeType.YES, marketId: 'mkt_lakers_win' },
  { user: 'MambaForever', shares: 18000, side: OutcomeType.YES, marketId: 'mkt_lakers_win' },
  { user: 'ShowtimeLakers', shares: 14500, side: OutcomeType.YES, marketId: 'mkt_lakers_win' },
  { user: 'LakeShow', shares: 11200, side: OutcomeType.YES, marketId: 'mkt_lakers_win' },
  { user: 'PurpleAndGold', shares: 8900, side: OutcomeType.YES, marketId: 'mkt_lakers_win' },
  { user: 'DubNation', shares: 15000, side: OutcomeType.NO, marketId: 'mkt_lakers_win' },
  { user: 'WarriorFaithful', shares: 9800, side: OutcomeType.NO, marketId: 'mkt_lakers_win' },
  
  // ===== Lakers vs Warriors - Warriors =====
  { user: 'SplashBro', shares: 22000, side: OutcomeType.YES, marketId: 'mkt_warriors_win' },
  { user: 'CurryFan', shares: 16500, side: OutcomeType.YES, marketId: 'mkt_warriors_win' },
  { user: 'BayAreaHoops', shares: 12800, side: OutcomeType.YES, marketId: 'mkt_warriors_win' },
  { user: 'GSWDynasty', shares: 9500, side: OutcomeType.YES, marketId: 'mkt_warriors_win' },
  { user: 'LeBronStan', shares: 13500, side: OutcomeType.NO, marketId: 'mkt_warriors_win' },
  { user: 'LakerFaithful', shares: 8200, side: OutcomeType.NO, marketId: 'mkt_warriors_win' },
  
  // ===== UFC 300 - Pereira =====
  { user: 'Poatan', shares: 85000, side: OutcomeType.YES, marketId: 'mkt_pereira_win' },
  { user: 'ChampChamp', shares: 68000, side: OutcomeType.YES, marketId: 'mkt_pereira_win' },
  { user: 'KnockoutKing', shares: 52000, side: OutcomeType.YES, marketId: 'mkt_pereira_win' },
  { user: 'BrazilMMA', shares: 38500, side: OutcomeType.YES, marketId: 'mkt_pereira_win' },
  { user: 'LHWFan', shares: 28000, side: OutcomeType.YES, marketId: 'mkt_pereira_win' },
  { user: 'HillToppers', shares: 45000, side: OutcomeType.NO, marketId: 'mkt_pereira_win' },
  { user: 'UFCContrarian', shares: 32000, side: OutcomeType.NO, marketId: 'mkt_pereira_win' },
  
  // ===== UFC 300 - Draw =====
  { user: 'SafeBet', shares: 5000, side: OutcomeType.YES, marketId: 'mkt_ufc_draw' },
  { user: 'DrawHunter', shares: 3200, side: OutcomeType.YES, marketId: 'mkt_ufc_draw' },
  { user: 'LongShotLarry', shares: 1800, side: OutcomeType.YES, marketId: 'mkt_ufc_draw' },
  { user: 'RealityCheck', shares: 8500, side: OutcomeType.NO, marketId: 'mkt_ufc_draw' },
  { user: 'NoDrawNoWay', shares: 6200, side: OutcomeType.NO, marketId: 'mkt_ufc_draw' },
  
  // ===== UFC 300 - Hill =====
  { user: 'SweetDreams', shares: 65000, side: OutcomeType.YES, marketId: 'mkt_hill_win' },
  { user: 'HillClimber', shares: 48000, side: OutcomeType.YES, marketId: 'mkt_hill_win' },
  { user: 'ChampionMaker', shares: 35000, side: OutcomeType.YES, marketId: 'mkt_hill_win' },
  { user: 'Underdog', shares: 22000, side: OutcomeType.YES, marketId: 'mkt_hill_win' },
  { user: 'PoatanBeliever', shares: 55000, side: OutcomeType.NO, marketId: 'mkt_hill_win' },
  { user: 'KOArtist', shares: 38000, side: OutcomeType.NO, marketId: 'mkt_hill_win' },

  // ===== LeBron 30+ Points =====
  { user: 'LeBronStats', shares: 8500, side: OutcomeType.YES, marketId: 'mkt_5' },
  { user: 'PropBetPro', shares: 6200, side: OutcomeType.YES, marketId: 'mkt_5' },
  { user: 'PointsGalore', shares: 4800, side: OutcomeType.YES, marketId: 'mkt_5' },
  { user: 'NBAAnalyst', shares: 3500, side: OutcomeType.YES, marketId: 'mkt_5' },
  { user: 'RestNights', shares: 7200, side: OutcomeType.NO, marketId: 'mkt_5' },
  { user: 'LoadManagement', shares: 5500, side: OutcomeType.NO, marketId: 'mkt_5' },
  { user: 'AgeFactor', shares: 4100, side: OutcomeType.NO, marketId: 'mkt_5' },

  // ===== Tennis - Alcaraz =====
  { user: 'NadalFan', shares: 45000, side: OutcomeType.YES, marketId: 'mkt_alcaraz_win' },
  { user: 'SpanishArmada', shares: 35000, side: OutcomeType.YES, marketId: 'mkt_alcaraz_win' },
  { user: 'NextGenTennis', shares: 27500, side: OutcomeType.YES, marketId: 'mkt_alcaraz_win' },
  { user: 'ClayKing', shares: 19800, side: OutcomeType.YES, marketId: 'mkt_alcaraz_win' },
  { user: 'ATPTour', shares: 14200, side: OutcomeType.YES, marketId: 'mkt_alcaraz_win' },
  { user: 'SinnerFanatic', shares: 32000, side: OutcomeType.NO, marketId: 'mkt_alcaraz_win' },
  { user: 'ItalianTennis', shares: 22000, side: OutcomeType.NO, marketId: 'mkt_alcaraz_win' },
  
  // ===== Tennis - Sinner =====
  { user: 'CarotaBoys', shares: 42000, side: OutcomeType.YES, marketId: 'mkt_sinner_win' },
  { user: 'ForzaItalia', shares: 33500, side: OutcomeType.YES, marketId: 'mkt_sinner_win' },
  { user: 'RedHeadRocket', shares: 25000, side: OutcomeType.YES, marketId: 'mkt_sinner_win' },
  { user: 'SouthTyrol', shares: 18500, side: OutcomeType.YES, marketId: 'mkt_sinner_win' },
  { user: 'RisingStars', shares: 12800, side: OutcomeType.YES, marketId: 'mkt_sinner_win' },
  { user: 'AlcarazArmy', shares: 38000, side: OutcomeType.NO, marketId: 'mkt_sinner_win' },
  { user: 'SpainTennis', shares: 24500, side: OutcomeType.NO, marketId: 'mkt_sinner_win' },
];

// Mock Recent Trades (Updated with Market IDs from all market groups)
export const MOCK_TRADES: Trade[] = [
  // ===== Super Bowl - 49ers =====
  { id: 'tsb1', user: 'BradyBunches', type: 'Buy', outcome: OutcomeType.YES, amount: 10000, price: 0.35, timeAgo: '1m', marketId: 'mkt_sb_49ers' },
  { id: 'tsb2', user: 'NinerFaithful', type: 'Buy', outcome: OutcomeType.YES, amount: 8500, price: 0.35, timeAgo: '4m', marketId: 'mkt_sb_49ers' },
  { id: 'tsb3', user: '0xBa...3f2', type: 'Sell', outcome: OutcomeType.NO, amount: 15000, price: 0.65, timeAgo: '8m', marketId: 'mkt_sb_49ers' },
  { id: 'tsb4', user: 'GoldRush', type: 'Buy', outcome: OutcomeType.YES, amount: 5200, price: 0.34, timeAgo: '15m', marketId: 'mkt_sb_49ers' },
  { id: 'tsb5', user: 'ChiefsKingdom', type: 'Buy', outcome: OutcomeType.NO, amount: 12000, price: 0.65, timeAgo: '22m', marketId: 'mkt_sb_49ers' },
  
  // ===== Super Bowl - Chiefs =====
  { id: 'tsb6', user: 'Swiftie', type: 'Buy', outcome: OutcomeType.YES, amount: 5000, price: 0.28, timeAgo: '3m', marketId: 'mkt_sb_chiefs' },
  { id: 'tsb7', user: 'KCRoyal', type: 'Buy', outcome: OutcomeType.YES, amount: 7500, price: 0.28, timeAgo: '7m', marketId: 'mkt_sb_chiefs' },
  { id: 'tsb8', user: '0xAc...7e1', type: 'Sell', outcome: OutcomeType.YES, amount: 3200, price: 0.27, timeAgo: '18m', marketId: 'mkt_sb_chiefs' },
  { id: 'tsb9', user: 'ArrowHead', type: 'Buy', outcome: OutcomeType.YES, amount: 9000, price: 0.27, timeAgo: '35m', marketId: 'mkt_sb_chiefs' },
  
  // ===== Super Bowl - Ravens =====
  { id: 'tsb10', user: 'LamarFan', type: 'Buy', outcome: OutcomeType.YES, amount: 4500, price: 0.20, timeAgo: '12m', marketId: 'mkt_sb_ravens' },
  { id: 'tsb11', user: 'BmoreBeast', type: 'Buy', outcome: OutcomeType.YES, amount: 3200, price: 0.20, timeAgo: '28m', marketId: 'mkt_sb_ravens' },
  { id: 'tsb12', user: 'Skeptic99', type: 'Buy', outcome: OutcomeType.NO, amount: 6000, price: 0.80, timeAgo: '45m', marketId: 'mkt_sb_ravens' },
  
  // ===== Super Bowl - Lions =====
  { id: 'tsb13', user: 'MotorCityDan', type: 'Buy', outcome: OutcomeType.YES, amount: 2800, price: 0.12, timeAgo: '20m', marketId: 'mkt_sb_lions' },
  { id: 'tsb14', user: 'DetroitDiehard', type: 'Buy', outcome: OutcomeType.YES, amount: 1500, price: 0.12, timeAgo: '1h', marketId: 'mkt_sb_lions' },
  { id: 'tsb15', user: 'Realist', type: 'Buy', outcome: OutcomeType.NO, amount: 8000, price: 0.88, timeAgo: '2h', marketId: 'mkt_sb_lions' },

  // ===== Wolves vs Man Utd - Wolves =====
  { id: 't1', user: '0x4e...5cd', type: 'Buy', outcome: OutcomeType.YES, amount: 500, price: 0.31, timeAgo: '2m', marketId: 'mkt_wolves_win' },
  { id: 't2', user: 'BetZilla', type: 'Sell', outcome: OutcomeType.NO, amount: 1200, price: 0.69, timeAgo: '5m', marketId: 'mkt_wolves_win' },
  { id: 't2a', user: 'WolvesPack', type: 'Buy', outcome: OutcomeType.YES, amount: 2800, price: 0.31, timeAgo: '11m', marketId: 'mkt_wolves_win' },
  { id: 't2b', user: '0x7f...2ab', type: 'Sell', outcome: OutcomeType.YES, amount: 1500, price: 0.30, timeAgo: '25m', marketId: 'mkt_wolves_win' },
  { id: 't2c', user: 'GoldFever', type: 'Buy', outcome: OutcomeType.YES, amount: 3500, price: 0.30, timeAgo: '42m', marketId: 'mkt_wolves_win' },
  
  // ===== Wolves vs Man Utd - Draw =====
  { id: 't4', user: 'Vespucci', type: 'Buy', outcome: OutcomeType.YES, amount: 5000, price: 0.26, timeAgo: '45m', marketId: 'mkt_wolves_draw' },
  { id: 't4a', user: 'DrawSpecialist', type: 'Buy', outcome: OutcomeType.YES, amount: 2200, price: 0.26, timeAgo: '1h', marketId: 'mkt_wolves_draw' },
  { id: 't4b', user: '0x9c...1ef', type: 'Sell', outcome: OutcomeType.NO, amount: 3800, price: 0.74, timeAgo: '2h', marketId: 'mkt_wolves_draw' },
  
  // ===== Wolves vs Man Utd - Man Utd =====
  { id: 't3', user: 'Eatpraylove', type: 'Buy', outcome: OutcomeType.YES, amount: 250, price: 0.43, timeAgo: '12m', marketId: 'mkt_wolves_manu' },
  { id: 't3a', user: 'RedArmy', type: 'Buy', outcome: OutcomeType.YES, amount: 4200, price: 0.43, timeAgo: '18m', marketId: 'mkt_wolves_manu' },
  { id: 't3b', user: 'MUFC_Forever', type: 'Buy', outcome: OutcomeType.YES, amount: 6500, price: 0.42, timeAgo: '32m', marketId: 'mkt_wolves_manu' },
  { id: 't3c', user: '0xBb...8cd', type: 'Sell', outcome: OutcomeType.YES, amount: 2100, price: 0.42, timeAgo: '55m', marketId: 'mkt_wolves_manu' },
  { id: 't3d', user: 'BigSixBets', type: 'Buy', outcome: OutcomeType.YES, amount: 8000, price: 0.43, timeAgo: '1h', marketId: 'mkt_wolves_manu' },

  // ===== Lakers vs Warriors - Lakers =====
  { id: 't7a', user: 'LakeShowLou', type: 'Buy', outcome: OutcomeType.YES, amount: 3500, price: 0.62, timeAgo: '3m', marketId: 'mkt_lakers_win' },
  { id: 't7b', user: 'PurpleGold', type: 'Buy', outcome: OutcomeType.YES, amount: 2800, price: 0.62, timeAgo: '9m', marketId: 'mkt_lakers_win' },
  { id: 't7c', user: '0x3d...9ab', type: 'Sell', outcome: OutcomeType.NO, amount: 1900, price: 0.38, timeAgo: '17m', marketId: 'mkt_lakers_win' },
  { id: 't7d', user: 'BronArmy', type: 'Buy', outcome: OutcomeType.YES, amount: 5200, price: 0.61, timeAgo: '28m', marketId: 'mkt_lakers_win' },
  { id: 't7e', user: 'LABasketball', type: 'Buy', outcome: OutcomeType.YES, amount: 4100, price: 0.61, timeAgo: '45m', marketId: 'mkt_lakers_win' },
  
  // ===== Lakers vs Warriors - Warriors =====
  { id: 't7', user: 'CurryChef', type: 'Sell', outcome: OutcomeType.YES, amount: 2000, price: 0.38, timeAgo: '10m', marketId: 'mkt_warriors_win' },
  { id: 't7f', user: 'DubCity', type: 'Buy', outcome: OutcomeType.YES, amount: 2400, price: 0.38, timeAgo: '14m', marketId: 'mkt_warriors_win' },
  { id: 't7g', user: 'Splash4', type: 'Buy', outcome: OutcomeType.YES, amount: 3100, price: 0.37, timeAgo: '23m', marketId: 'mkt_warriors_win' },
  { id: 't7h', user: '0x8e...4cd', type: 'Buy', outcome: OutcomeType.NO, amount: 4500, price: 0.62, timeAgo: '38m', marketId: 'mkt_warriors_win' },
  { id: 't7i', user: 'GSDubs', type: 'Buy', outcome: OutcomeType.YES, amount: 1800, price: 0.37, timeAgo: '52m', marketId: 'mkt_warriors_win' },

  // ===== UFC 300 - Pereira =====
  { id: 't8', user: 'DanaWhite', type: 'Buy', outcome: OutcomeType.YES, amount: 1500, price: 0.54, timeAgo: '1h', marketId: 'mkt_pereira_win' },
  { id: 't8a', user: 'PoatanFan', type: 'Buy', outcome: OutcomeType.YES, amount: 4200, price: 0.54, timeAgo: '5m', marketId: 'mkt_pereira_win' },
  { id: 't8b', user: 'MMABets', type: 'Buy', outcome: OutcomeType.YES, amount: 6800, price: 0.53, timeAgo: '15m', marketId: 'mkt_pereira_win' },
  { id: 't8c', user: '0xCf...2de', type: 'Sell', outcome: OutcomeType.YES, amount: 2500, price: 0.53, timeAgo: '28m', marketId: 'mkt_pereira_win' },
  { id: 't8d', user: 'KOKing', type: 'Buy', outcome: OutcomeType.YES, amount: 5500, price: 0.54, timeAgo: '42m', marketId: 'mkt_pereira_win' },
  { id: 't8e', user: 'BrazilMMA', type: 'Buy', outcome: OutcomeType.YES, amount: 7200, price: 0.53, timeAgo: '1h', marketId: 'mkt_pereira_win' },
  
  // ===== UFC 300 - Draw =====
  { id: 't8f', user: 'LongShot', type: 'Buy', outcome: OutcomeType.YES, amount: 800, price: 0.08, timeAgo: '2h', marketId: 'mkt_ufc_draw' },
  { id: 't8g', user: 'DrawHunter', type: 'Buy', outcome: OutcomeType.YES, amount: 500, price: 0.08, timeAgo: '4h', marketId: 'mkt_ufc_draw' },
  { id: 't8h', user: '0x1a...9bc', type: 'Buy', outcome: OutcomeType.NO, amount: 5000, price: 0.92, timeAgo: '6h', marketId: 'mkt_ufc_draw' },
  
  // ===== UFC 300 - Hill =====
  { id: 't8i', user: 'HillTopFan', type: 'Buy', outcome: OutcomeType.YES, amount: 3800, price: 0.38, timeAgo: '8m', marketId: 'mkt_hill_win' },
  { id: 't8j', user: 'Underdog', type: 'Buy', outcome: OutcomeType.YES, amount: 5200, price: 0.38, timeAgo: '22m', marketId: 'mkt_hill_win' },
  { id: 't8k', user: '0xFa...5ab', type: 'Sell', outcome: OutcomeType.NO, amount: 2800, price: 0.62, timeAgo: '35m', marketId: 'mkt_hill_win' },
  { id: 't8l', user: 'SweetDreamer', type: 'Buy', outcome: OutcomeType.YES, amount: 4500, price: 0.37, timeAgo: '1h', marketId: 'mkt_hill_win' },

  // ===== LeBron 30+ Points =====
  { id: 'tlb1', user: 'PropMaster', type: 'Buy', outcome: OutcomeType.YES, amount: 1200, price: 0.35, timeAgo: '6m', marketId: 'mkt_5' },
  { id: 'tlb2', user: 'LeBronWatcher', type: 'Buy', outcome: OutcomeType.YES, amount: 800, price: 0.35, timeAgo: '18m', marketId: 'mkt_5' },
  { id: 'tlb3', user: '0x5d...7ef', type: 'Sell', outcome: OutcomeType.YES, amount: 600, price: 0.34, timeAgo: '32m', marketId: 'mkt_5' },
  { id: 'tlb4', user: 'NBAProps', type: 'Buy', outcome: OutcomeType.NO, amount: 2200, price: 0.65, timeAgo: '48m', marketId: 'mkt_5' },
  { id: 'tlb5', user: 'StatGeek', type: 'Buy', outcome: OutcomeType.YES, amount: 1500, price: 0.35, timeAgo: '1h', marketId: 'mkt_5' },
  { id: 'tlb6', user: 'RestDays', type: 'Buy', outcome: OutcomeType.NO, amount: 1800, price: 0.65, timeAgo: '2h', marketId: 'mkt_5' },

  // ===== Tennis - Alcaraz =====
  { id: 't9', user: 'FedExpress', type: 'Buy', outcome: OutcomeType.YES, amount: 3000, price: 0.52, timeAgo: '30m', marketId: 'mkt_alcaraz_win' },
  { id: 't9a', user: 'VamosCarlos', type: 'Buy', outcome: OutcomeType.YES, amount: 4500, price: 0.52, timeAgo: '7m', marketId: 'mkt_alcaraz_win' },
  { id: 't9b', user: 'TennisTrader', type: 'Buy', outcome: OutcomeType.YES, amount: 2800, price: 0.51, timeAgo: '19m', marketId: 'mkt_alcaraz_win' },
  { id: 't9c', user: '0xDe...3fg', type: 'Sell', outcome: OutcomeType.NO, amount: 3200, price: 0.48, timeAgo: '38m', marketId: 'mkt_alcaraz_win' },
  { id: 't9d', user: 'SpainTennis', type: 'Buy', outcome: OutcomeType.YES, amount: 5500, price: 0.52, timeAgo: '55m', marketId: 'mkt_alcaraz_win' },
  
  // ===== Tennis - Sinner =====
  { id: 't9e', user: 'ForzaJannik', type: 'Buy', outcome: OutcomeType.YES, amount: 3800, price: 0.48, timeAgo: '4m', marketId: 'mkt_sinner_win' },
  { id: 't9f', user: 'ItalianPride', type: 'Buy', outcome: OutcomeType.YES, amount: 2900, price: 0.48, timeAgo: '16m', marketId: 'mkt_sinner_win' },
  { id: 't9g', user: '0xAb...8hi', type: 'Buy', outcome: OutcomeType.YES, amount: 4200, price: 0.47, timeAgo: '29m', marketId: 'mkt_sinner_win' },
  { id: 't9h', user: 'NextGenFan', type: 'Sell', outcome: OutcomeType.YES, amount: 1600, price: 0.47, timeAgo: '45m', marketId: 'mkt_sinner_win' },
  { id: 't9i', user: 'ATPWatcher', type: 'Buy', outcome: OutcomeType.YES, amount: 5100, price: 0.48, timeAgo: '1h', marketId: 'mkt_sinner_win' },
];