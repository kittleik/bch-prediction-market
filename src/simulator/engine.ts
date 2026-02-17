/**
 * Trading Simulator — SimulatorEngine
 *
 * Orchestrates scenario execution: creates agents, funds wallets,
 * runs scenario steps, collects assertions, and reports results.
 *
 * Runs on the coordinator server (has access to coordinator wallet
 * for BCH funding and ElectrumNetworkProvider for on-chain queries).
 */

import { ElectrumNetworkProvider, SignatureTemplate, TransactionBuilder } from 'cashscript';
import { coordinator } from '../../scripts/common.js';
import { TradingAgent } from './agent.js';
import { SimulatorLogger } from './logger.js';
import { getScenario, listScenarios } from './scenarios/index.js';
import type {
  SimulatorRun,
  SimulatorStatus,
  SimulatorRunSummary,
  ScenarioConfig,
  ScenarioContext,
  StepResult,
  AssertionResult,
  AgentSummary,
} from './types.js';

// =============================================================================
// Constants
// =============================================================================

const AGENT_NAMES = [
  'Alice', 'Bob', 'Charlie', 'Dave', 'Eve',
  'Frank', 'Grace', 'Heidi', 'Ivan', 'Judy',
];

const DEFAULT_AGENT_BCH = 50_000n; // sats to send each agent
const MAX_HISTORY = 50;
const DEFAULT_DELAY_MS = 3000;

// =============================================================================
// SimulatorEngine
// =============================================================================

export class SimulatorEngine {
  status: SimulatorStatus['status'] = 'idle';
  currentRun: SimulatorRun | null = null;
  history: SimulatorRun[] = [];

  private provider: ElectrumNetworkProvider;
  private coordinatorUrl: string;
  private orderbookUrl: string;
  private abortController: AbortController | null = null;

  constructor(opts: {
    coordinatorUrl: string;
    orderbookUrl: string;
  }) {
    this.provider = new ElectrumNetworkProvider('chipnet');
    this.coordinatorUrl = opts.coordinatorUrl;
    this.orderbookUrl = opts.orderbookUrl;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** Start a scenario. Returns the run ID. Only one scenario can run at a time. */
  async startScenario(
    scenarioId: string,
    config?: ScenarioConfig,
  ): Promise<string> {
    if (this.status === 'running') {
      throw new Error('A scenario is already running. Stop it first.');
    }

    const scenario = getScenario(scenarioId);
    if (!scenario) {
      throw new Error(`Unknown scenario: ${scenarioId}`);
    }

    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const logger = new SimulatorLogger();

    this.currentRun = {
      id: runId,
      scenarioId: scenario.definition.id,
      scenarioName: scenario.definition.name,
      status: 'running',
      startedAt: new Date(),
      agents: [],
      steps: [],
      assertions: [],
      logs: [],
      config: config ?? {},
    };

    this.status = 'running';
    this.abortController = new AbortController();

    logger.info(`Starting scenario: ${scenario.definition.name}`, {
      step: 'init',
    });

    // Run scenario asynchronously
    this.executeScenario(scenario, config ?? {}, logger, runId).catch(
      (err) => {
        logger.error(`Scenario failed: ${err.message}`);
        if (this.currentRun?.id === runId) {
          this.currentRun.status = 'failed';
          this.currentRun.error = err.message;
          this.currentRun.completedAt = new Date();
          this.currentRun.logs = logger.getAllEntries();
          this.status = 'error';
          this.archiveRun();
        }
      },
    );

    return runId;
  }

  /** Stop the current scenario */
  async stop(): Promise<void> {
    if (this.status !== 'running' || !this.currentRun) {
      return;
    }

    this.status = 'stopping';
    this.abortController?.abort();

    if (this.currentRun) {
      this.currentRun.status = 'stopped';
      this.currentRun.completedAt = new Date();
      this.archiveRun();
    }

    this.status = 'idle';
  }

  /** Get current engine status with live logs */
  getStatus(): SimulatorStatus & { currentRun: SimulatorRun | null } {
    return {
      status: this.status,
      currentRun: this.currentRun,
      historyCount: this.history.length,
    };
  }

  /** Get results of a specific run */
  getRunResults(runId: string): SimulatorRun | null {
    if (this.currentRun?.id === runId) return this.currentRun;
    return this.history.find((r) => r.id === runId) ?? null;
  }

  /** Get run history summaries */
  getHistory(): SimulatorRunSummary[] {
    return this.history.map((r) => ({
      id: r.id,
      scenarioId: r.scenarioId,
      scenarioName: r.scenarioName,
      status: r.status,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt?.toISOString(),
      assertionsPassed: r.assertions.filter((a) => a.status === 'passed').length,
      assertionsFailed: r.assertions.filter((a) => a.status === 'failed').length,
      assertionsTotal: r.assertions.length,
    }));
  }

  /** List available scenarios */
  getScenarios() {
    return listScenarios();
  }

  // ---------------------------------------------------------------------------
  // Private — Scenario Execution
  // ---------------------------------------------------------------------------

  private async executeScenario(
    scenario: ReturnType<typeof getScenario>,
    config: ScenarioConfig,
    logger: SimulatorLogger,
    runId: string,
  ): Promise<void> {
    if (!scenario || !this.currentRun) return;

    const run = this.currentRun;
    const mergedConfig = {
      marketId: config.marketId ?? null,
      agentCount: config.agentCount ?? scenario.definition.agentCount,
      rounds: config.rounds ?? 20,
      delayMs: config.delayMs ?? DEFAULT_DELAY_MS,
    };

    try {
      // 1. Resolve or create market
      let marketId = mergedConfig.marketId;
      let marketData: ScenarioContext['marketData'];

      if (marketId) {
        logger.info(`Using existing market: ${marketId}`, { step: 'setup' });
        marketData = await this.fetchMarketData(marketId);
      } else {
        logger.info('Creating fresh market for scenario...', { step: 'setup' });
        const created = await this.createFreshMarket(
          `[Sim] ${scenario.definition.name}`,
        );
        marketId = created.marketId;
        marketData = created.marketData;
        logger.success(`Market created: ${marketId}`, {
          step: 'setup',
          txid: marketId,
        });
      }

      run.marketId = marketId;

      // 2. Create and fund agents
      const agents: TradingAgent[] = [];
      for (let i = 0; i < mergedConfig.agentCount; i++) {
        if (this.isAborted()) throw new Error('Scenario stopped by user');

        const name = AGENT_NAMES[i] ?? `Agent${i}`;
        const agent = new TradingAgent({
          id: `agent-${i}`,
          name,
          provider: this.provider,
          logger,
          coordinatorUrl: this.coordinatorUrl,
          orderbookUrl: this.orderbookUrl,
        });

        await agent.initialize();
        agents.push(agent);
      }

      logger.info(`Created ${agents.length} agent(s)`, { step: 'setup' });

      // Fund agents sequentially (avoid UTXO contention on coordinator wallet)
      for (const agent of agents) {
        if (this.isAborted()) throw new Error('Scenario stopped by user');

        logger.info(`Funding ${agent.name}...`, {
          step: 'funding',
          agent: agent.name,
        });

        // Claim MUSD from faucet
        await agent.claimMusd();
        await this.sleep(mergedConfig.delayMs);

        // Send BCH from coordinator wallet
        await this.sendBchToAgent(agent, DEFAULT_AGENT_BCH);
        await this.sleep(mergedConfig.delayMs);

        // Verify balances
        await agent.refreshBalances();
        logger.success(
          `${agent.name} funded: ${agent.musdBalance / 1_000_000n} MUSD, ${agent.bchBalance} sats`,
          { agent: agent.name, step: 'funding' },
        );
      }

      // Update agent summaries
      run.agents = agents.map((a) => a.getSummary());

      // 3. Build scenario context
      const steps: StepResult[] = [];
      const assertions: AssertionResult[] = [];

      const ctx: ScenarioContext = {
        agents,
        marketId,
        marketData,
        config: mergedConfig,
        logger,
        coordinatorUrl: this.coordinatorUrl,
        orderbookUrl: this.orderbookUrl,

        assert: (name: string, condition: boolean, message?: string) => {
          const result: AssertionResult = {
            name,
            status: condition ? 'passed' : 'failed',
            message,
          };
          assertions.push(result);
          run.assertions = assertions;

          if (condition) {
            logger.success(`ASSERT PASS: ${name}`, { step: 'assert' });
          } else {
            logger.error(
              `ASSERT FAIL: ${name}${message ? ' — ' + message : ''}`,
              { step: 'assert' },
            );
          }
        },

        step: async (name: string, fn: () => Promise<void>) => {
          if (this.isAborted()) throw new Error('Scenario stopped by user');

          const stepResult: StepResult = {
            name,
            status: 'running',
            startedAt: new Date(),
          };
          steps.push(stepResult);
          run.steps = steps;
          run.logs = logger.getAllEntries();

          logger.info(`Step: ${name}`, { step: name });

          try {
            await fn();
            stepResult.status = 'completed';
            stepResult.completedAt = new Date();
          } catch (err: any) {
            stepResult.status = 'failed';
            stepResult.completedAt = new Date();
            stepResult.error = err.message;
            logger.error(`Step failed: ${name} — ${err.message}`, {
              step: name,
            });
            throw err;
          }

          // Update run state after each step
          run.agents = agents.map((a) => a.getSummary());
          run.logs = logger.getAllEntries();
        },

        sleep: (ms: number) => this.sleep(ms),

        resolveMarket: async (mId: string, outcome: 0 | 1) => {
          const resp = await fetch(`${this.coordinatorUrl}/markets/${mId}/resolve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ outcome }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({ message: resp.statusText }));
            return { success: false };
          }
          const data = await resp.json();
          return { success: true, txid: data.txid };
        },

        fetchMarketData: (mId: string) => this.fetchMarketData(mId),

        createLinkedMarkets: async (params: { name: string; description: string; outcomes: string[] }) => {
          const resp = await fetch(`${this.coordinatorUrl}/linked-markets`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...params, autoActivate: true }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({ message: resp.statusText }));
            throw new Error(`Create linked markets failed: ${err.message}`);
          }
          const data = await resp.json();
          return {
            linkedId: data.linkedMarkets?.id || data.id,
            marketIds: data.linkedMarkets?.marketIds || data.marketIds || [],
            markets: data.markets || [],
          };
        },

        resolveLinkedMarkets: async (linkedId: string, winningOutcomeIndex: number) => {
          const resp = await fetch(`${this.coordinatorUrl}/linked-markets/${linkedId}/resolve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ winningOutcomeIndex }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({ message: resp.statusText }));
            throw new Error(`Resolve linked markets failed: ${err.message}`);
          }
          const data = await resp.json();
          return { success: data.success, results: data.results || [] };
        },

        refillMarketWallet: async (mId: string, amount = 50000) => {
          const resp = await fetch(`${this.coordinatorUrl}/markets/${mId}/fund-wallet`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount }),
          });
          if (!resp.ok) {
            const err = await resp.json().catch(() => ({ message: resp.statusText }));
            throw new Error(`Fund market wallet failed: ${err.message}`);
          }
          return resp.json();
        },
      };

      // 4. Execute scenario function
      await scenario.execute(ctx);

      // 5. Final balance refresh
      for (const agent of agents) {
        await agent.refreshBalances();
      }

      // 6. Complete
      run.status = 'completed';
      run.completedAt = new Date();
      run.agents = agents.map((a) => a.getSummary());
      run.steps = steps;
      run.assertions = assertions;
      run.logs = logger.getAllEntries();

      const passed = assertions.filter((a) => a.status === 'passed').length;
      const failed = assertions.filter((a) => a.status === 'failed').length;
      logger.success(
        `Scenario completed: ${passed} passed, ${failed} failed (${assertions.length} total)`,
        { step: 'done' },
      );

      this.status = failed > 0 ? 'error' : 'completed';
      this.archiveRun();
    } catch (err: any) {
      if (this.isAborted()) {
        run.status = 'stopped';
        logger.warn('Scenario stopped by user');
      } else {
        run.status = 'failed';
        run.error = err.message;
        logger.error(`Scenario failed: ${err.message}`);
        this.status = 'error';
      }
      run.completedAt = new Date();
      run.logs = logger.getAllEntries();
      this.archiveRun();
    }
  }

  // ---------------------------------------------------------------------------
  // Private — Market Operations
  // ---------------------------------------------------------------------------

  /** Fetch market data from coordinator */
  private async fetchMarketData(
    marketId: string,
  ): Promise<ScenarioContext['marketData']> {
    const resp = await fetch(`${this.coordinatorUrl}/markets/${marketId}`);
    if (!resp.ok) throw new Error(`Market not found: ${marketId}`);
    const data = await resp.json();

    return {
      yesCategory: data.yesCategory || data.yesCategoryTxid,
      noCategory: data.noCategory || data.noCategoryTxid,
      yesCategoryTxid: data.yesCategoryTxid || data.yesCategory,
      noCategoryTxid: data.noCategoryTxid || data.noCategory,
      contractAddress: data.contractAddress || '',
      walletPublicKeyHash: data.walletPublicKeyHash || '',
    };
  }

  /** Create a fresh market via coordinator API */
  private async createFreshMarket(question: string): Promise<{
    marketId: string;
    marketData: ScenarioContext['marketData'];
  }> {
    const resp = await fetch(`${this.coordinatorUrl}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({ message: resp.statusText }));
      throw new Error(`Market creation failed: ${err.message}`);
    }

    const data = await resp.json();
    const market = data.market || data;
    const marketId = market.id || market.marketId;

    // The market is created as active (instant pre-mint), fetch full data
    const marketData = await this.fetchMarketData(marketId);

    return { marketId, marketData };
  }

  // ---------------------------------------------------------------------------
  // Private — Agent Funding
  // ---------------------------------------------------------------------------

  /**
   * Send BCH from coordinator wallet to an agent.
   * Uses TransactionBuilder with the global coordinator key.
   */
  private async sendBchToAgent(
    agent: TradingAgent,
    amount: bigint,
  ): Promise<string> {
    const sigTemplate = new SignatureTemplate(coordinator.privateKey);

    // Get coordinator BCH UTXOs
    const utxos = await this.provider.getUtxos(coordinator.address);
    const bchUtxos = utxos
      .filter((u) => !u.token && u.satoshis >= amount + 500n)
      .sort((a, b) => Number(a.satoshis - b.satoshis)); // smallest sufficient first

    if (bchUtxos.length === 0) {
      // Try token address too
      const tokenUtxos = await this.provider.getUtxos(coordinator.tokenAddress);
      const moreBch = tokenUtxos.filter(
        (u) => !u.token && u.satoshis >= amount + 500n,
      );
      bchUtxos.push(...moreBch);
    }

    if (bchUtxos.length === 0) {
      throw new Error(
        `Coordinator has no BCH UTXO >= ${amount + 500n} sats for agent funding`,
      );
    }

    const fundingUtxo = bchUtxos[0];
    const tx = new TransactionBuilder({ provider: this.provider })
      .addInput(fundingUtxo, sigTemplate.unlockP2PKH())
      .addOutput({
        to: agent.wallet.address,
        amount,
      });

    const change = fundingUtxo.satoshis - amount - 500n;
    if (change > 546n) {
      tx.addOutput({
        to: coordinator.address,
        amount: change,
      });
    }

    const result = await tx.send();
    return result.txid;
  }

  // ---------------------------------------------------------------------------
  // Private — Helpers
  // ---------------------------------------------------------------------------

  private isAborted(): boolean {
    return this.abortController?.signal.aborted ?? false;
  }

  private archiveRun(): void {
    if (this.currentRun) {
      this.history.unshift(this.currentRun);
      if (this.history.length > MAX_HISTORY) {
        this.history = this.history.slice(0, MAX_HISTORY);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
