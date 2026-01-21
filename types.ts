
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
  probYes: number | null; // 0.0 to 1.0, null if no trades yet
  probNo: number | null; // 0.0 to 1.0, null if no trades yet
  liquidity: number; // in MUSD
  description: string;
  // Resolution metadata
  resolutionDate?: string;     // Expected resolution date (ISO string)
  resolutionCriteria?: string; // Clear rules for how market resolves
  // Grouping fields for events with multiple outcomes (e.g. Soccer Match)
  group?: string;       // ID to link markets together (legacy)
  groupTitle?: string;  // Title for the group card (e.g. "Wolves vs Man Utd") (legacy)
  outcomeLabel?: string; // Label for this specific market's YES outcome (e.g. "Wolves", "Draw")
  color?: string;        // Hex color for the outcome bar (e.g. team color)
  sortOrder?: number;    // Explicit order for display in tabs
  // Linked market group fields (from backend)
  isPartOfGroup?: boolean;   // Is this market part of a linked group?
  groupId?: string;          // ID of the linked market group
  groupName?: string;        // Human-readable group name
  totalOutcomes?: number;    // How many markets in the group
  // On-chain fields (populated when market is deployed)
  tokenCategory?: string; // CashToken category ID (hex) for this market's YES/NO tokens
  yesCategoryTxid?: string; // YES token category in txid format (big-endian)
  noCategoryTxid?: string; // NO token category in txid format (big-endian)
  contractAddress?: string; // Address of the prediction market contract
  // Resolution fields
  status?: 'pending' | 'active' | 'resolved';
  outcome?: 'yes' | 'no'; // Which side won (only set when resolved)
  // MarketManager fields
  walletPublicKeyHash?: string; // Market-specific coordinator PKH (for MarketManager architecture)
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

// Chart time range configuration
export type ChartTimeRange = '1H' | '1D' | '1W' | 'ALL';

export const CHART_RANGE_CONFIG: Record<ChartTimeRange, { bucketMinutes: number; limitBuckets: number; label: string }> = {
  '1H': { bucketMinutes: 5, limitBuckets: 12, label: 'Probability History (1H)' },
  '1D': { bucketMinutes: 15, limitBuckets: 96, label: 'Probability History (24H)' },
  '1W': { bucketMinutes: 60, limitBuckets: 168, label: 'Probability History (1W)' },
  'ALL': { bucketMinutes: 240, limitBuckets: 180, label: 'Probability History (30D)' },
};
