
export enum OutcomeType {
  YES = 'YES',
  NO = 'NO'
}

export interface Market {
  id: string;
  question: string;
  category: string;
  subCategory?: string;
  volume: number; // in MUSD
  endDate: string;
  probYes: number; // 0.0 to 1.0
  probNo: number; // 0.0 to 1.0
  liquidity: number; // in MUSD
  description: string;
  // Grouping fields for events with multiple outcomes (e.g. Soccer Match)
  group?: string;       // ID to link markets together
  groupTitle?: string;  // Title for the group card (e.g. "Wolves vs Man Utd")
  outcomeLabel?: string; // Label for this specific market's YES outcome (e.g. "Wolves", "Draw")
  color?: string;        // Hex color for the outcome bar (e.g. team color)
  sortOrder?: number;    // Explicit order for display in tabs
  // On-chain fields (populated when market is deployed)
  tokenCategory?: string; // CashToken category ID (hex) for this market's YES/NO tokens
  contractAddress?: string; // Address of the prediction market contract
  // Resolution fields
  status?: 'pending' | 'active' | 'resolved';
  outcome?: 'yes' | 'no'; // Which side won (only set when resolved)
}

export interface OrderBookEntry {
  price: number;
  amount: number;
  total: number;
}

export interface OrderBookState {
  bids: OrderBookEntry[]; // Buy orders
  asks: OrderBookEntry[]; // Sell orders
}

export interface OrderBookBySide {
  [OutcomeType.YES]: OrderBookState;
  [OutcomeType.NO]: OrderBookState;
}

export interface ChartPoint {
  date: string;
  prob: number;
}

// For multi-outcome charts showing all probabilities over time
export interface MultiOutcomeChartPoint {
  date: string;
  [outcomeId: string]: number | string; // Dynamic keys for each outcome's probability
}

export interface OutcomeSeries {
  id: string;
  label: string;
  color: string;
}

export interface Comment {
  id: string;
  user: string;
  text: string;
  timeAgo: string;
  likes: number;
}

export interface Holder {
  user: string;
  shares: number;
  side: OutcomeType;
  marketId: string; // To link to specific outcome in a group
}

export interface Trade {
  id: string;
  user: string;
  type: 'Buy' | 'Sell';
  outcome: OutcomeType;
  amount: number;
  price: number;
  timeAgo: string;
  marketId: string; // To identify which bet this trade was for
}
