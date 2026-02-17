/**
 * Trading Simulator — Scenario Registry
 *
 * Central registry of all test scenarios.
 * Each scenario has a definition (metadata) and an execute function.
 */

import type { ScenarioDefinition, ScenarioFunction } from '../types.js';

// Scenario imports
import { crossBookBasicDef, crossBookBasicExecute } from './crossBookBasic.js';
import { priceImprovementDef, priceImprovementExecute } from './priceImprovement.js';
import { orderCancellationDef, orderCancellationExecute } from './orderCancellation.js';
import { secondaryTradingDef, secondaryTradingExecute } from './secondaryTrading.js';
import { marketOrdersDef, marketOrdersExecute } from './marketOrders.js';
import { fullLifecycleDef, fullLifecycleExecute } from './fullLifecycle.js';
import { stressTestDef, stressTestExecute } from './stressTest.js';
import { multiOutcomeDef, multiOutcomeExecute } from './multiOutcome.js';

// =============================================================================
// Registry
// =============================================================================

interface RegisteredScenario {
  definition: ScenarioDefinition;
  execute: ScenarioFunction;
}

const registry = new Map<string, RegisteredScenario>();

function register(def: ScenarioDefinition, execute: ScenarioFunction): void {
  registry.set(def.id, { definition: def, execute });
}

// Register all scenarios
register(crossBookBasicDef, crossBookBasicExecute);
register(priceImprovementDef, priceImprovementExecute);
register(orderCancellationDef, orderCancellationExecute);
register(secondaryTradingDef, secondaryTradingExecute);
register(marketOrdersDef, marketOrdersExecute);
register(fullLifecycleDef, fullLifecycleExecute);
register(stressTestDef, stressTestExecute);
register(multiOutcomeDef, multiOutcomeExecute);

// =============================================================================
// Public API
// =============================================================================

export function getScenario(id: string): RegisteredScenario | undefined {
  return registry.get(id);
}

export function listScenarios(): ScenarioDefinition[] {
  return Array.from(registry.values()).map((s) => s.definition);
}
