/**
 * Trading Simulator — Type Definitions
 */

// =============================================================================
// Log Entry
// =============================================================================

export interface LogEntry {
  timestamp: Date;
  level: 'info' | 'warn' | 'error' | 'debug' | 'success';
  agent?: string;
  step?: string;
  message: string;
  data?: Record<string, any>;
  txid?: string;
}

// =============================================================================
// Assertion
// =============================================================================

export interface AssertionResult {
  name: string;
  status: 'pending' | 'passed' | 'failed';
  message?: string;
  expected?: string;
  actual?: string;
}

// =============================================================================
// Step
// =============================================================================

export interface StepResult {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
}

// =============================================================================
// Agent Summary (for status reporting)
// =============================================================================

export interface AgentSummary {
  id: string;
  name: string;
  address: string;
  tokenAddress: string;
  musdBalance: string;
  bchBalance: string;
  orderCount: number;
  tokenHoldings: Record<string, string>;
}

// =============================================================================
// Order Tracking
// =============================================================================

export interface OrderRecord {
  orderId: string;
  intentId: string;
  marketId: string;
  side: 'buy' | 'sell';
  tokenType: 'yes' | 'no';
  amount: string;
  price: string;
  feeType: 'maker' | 'taker';
  status: 'open' | 'filled' | 'partial' | 'cancelled';
  lockTxid: string;
  lockVout: number;
  covenantAddress: string;
  covenantType: 'buy' | 'sell';
}

// =============================================================================
// Order Parameters
// =============================================================================

export interface LimitOrderParams {
  marketId: string;
  tokenType: 'yes' | 'no';
  amount: bigint;        // Raw token units (TOKEN_SCALE = 100,000 per share)
  price: bigint;         // PRICE_SCALE (100,000,000 = $1.00)
  tokenCategory: string; // YES or NO category txid
  coordinatorPkh: string;
  musdCategoryTxid: string;
}

export interface MarketOrderParams {
  marketId: string;
  tokenType: 'yes' | 'no';
  musdBudget: bigint;    // Max MUSD to spend
  tokenCategory: string;
  coordinatorPkh: string;
  musdCategoryTxid: string;
}

export interface OrderResult {
  success: boolean;
  orderId?: string;
  intentId?: string;
  status?: string;
  lockTxid?: string;
  feeType?: 'maker' | 'taker';
  error?: string;
}

export interface CancelOrderParams {
  marketId: string;
  tokenCategory: string;   // LE hex (on-chain format)
  pricePerToken: string;    // bigint as string
  musdCategory: string;     // LE hex
}

export interface CancelResult {
  success: boolean;
  txid?: string;
  error?: string;
}

export interface RedeemResult {
  success: boolean;
  txid?: string;
  musdReceived?: string;
  error?: string;
}

// =============================================================================
// Scenario
// =============================================================================

export interface ScenarioDefinition {
  id: string;
  name: string;
  description: string;
  agentCount: number;
  estimatedDuration: string;
  tags: string[];
}

export interface ScenarioConfig {
  marketId?: string | null;  // null = create fresh market
  agentCount?: number;
  rounds?: number;
  delayMs?: number;          // Delay between steps (default 3000)
}

export type ScenarioFunction = (ctx: ScenarioContext) => Promise<void>;

export interface ScenarioContext {
  agents: any[];  // TradingAgent[] — using any to avoid circular imports
  marketId: string;
  marketData: {
    yesCategory: string;       // LE hex — for covenant construction
    noCategory: string;        // LE hex — for covenant construction
    yesCategoryTxid: string;   // BE hex — for UTXO/token lookups
    noCategoryTxid: string;    // BE hex — for UTXO/token lookups
    contractAddress: string;
    walletPublicKeyHash: string;
  };
  config: Required<ScenarioConfig>;
  logger: any;    // SimulatorLogger
  assert: (name: string, condition: boolean, message?: string) => void;
  step: (name: string, fn: () => Promise<void>) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  coordinatorUrl: string;
  orderbookUrl: string;
  resolveMarket: (marketId: string, outcome: 0 | 1) => Promise<{ success: boolean; txid?: string }>;
  fetchMarketData: (marketId: string) => Promise<ScenarioContext['marketData']>;
  createLinkedMarkets: (params: {
    name: string; description: string; outcomes: string[];
  }) => Promise<{
    linkedId: string;
    marketIds: string[];
    markets: Array<{ id: string; outcome: string; yesCategory?: string; noCategory?: string }>;
  }>;
  resolveLinkedMarkets: (linkedId: string, winningOutcomeIndex: number) => Promise<{
    success: boolean;
    results: Array<{ marketId: string; outcome: string; result: string; txid?: string }>;
  }>;
  refillMarketWallet: (marketId: string, amount?: number) => Promise<{ success: boolean; txid: string }>;
}

// =============================================================================
// Simulator Run
// =============================================================================

export interface SimulatorRun {
  id: string;
  scenarioId: string;
  scenarioName: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  startedAt: Date;
  completedAt?: Date;
  marketId?: string;
  agents: AgentSummary[];
  steps: StepResult[];
  assertions: AssertionResult[];
  logs: LogEntry[];
  error?: string;
  config: ScenarioConfig;
}

export interface SimulatorStatus {
  status: 'idle' | 'running' | 'stopping' | 'completed' | 'error';
  currentRun: SimulatorRun | null;
  historyCount: number;
}

export interface SimulatorRunSummary {
  id: string;
  scenarioId: string;
  scenarioName: string;
  status: string;
  startedAt: string;
  completedAt?: string;
  assertionsPassed: number;
  assertionsFailed: number;
  assertionsTotal: number;
}
