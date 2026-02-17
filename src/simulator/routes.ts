/**
 * Trading Simulator — API Routes
 *
 * Mounted at /simulator on the coordinator server.
 * Provides control panel APIs for starting/stopping scenarios and polling status.
 */

import { Hono } from 'hono';
import { SimulatorEngine } from './engine.js';

// =============================================================================
// Engine Singleton
// =============================================================================

let engine: SimulatorEngine | null = null;

/** Initialize the engine (called when coordinator mounts routes) */
export function initSimulatorEngine(opts: {
  coordinatorUrl: string;
  orderbookUrl: string;
}): void {
  engine = new SimulatorEngine(opts);
  console.log('[Simulator] Engine initialized');
}

function getEngine(): SimulatorEngine {
  if (!engine) {
    throw new Error('Simulator engine not initialized');
  }
  return engine;
}

// =============================================================================
// Routes
// =============================================================================

export const simulatorRoutes = new Hono();

/**
 * GET /scenarios — List available scenarios
 */
simulatorRoutes.get('/scenarios', (c) => {
  try {
    const scenarios = getEngine().getScenarios();
    return c.json({ scenarios });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

/**
 * POST /start — Start a scenario
 * Body: { scenarioId: string, config?: ScenarioConfig }
 */
simulatorRoutes.post('/start', async (c) => {
  try {
    const body = await c.req.json();
    const { scenarioId, config } = body;

    if (!scenarioId) {
      return c.json({ error: 'scenarioId is required' }, 400);
    }

    const runId = await getEngine().startScenario(scenarioId, config);
    return c.json({ runId, status: 'running' });
  } catch (err: any) {
    return c.json({ error: err.message }, 400);
  }
});

/**
 * POST /stop — Stop the current scenario
 */
simulatorRoutes.post('/stop', async (c) => {
  try {
    await getEngine().stop();
    return c.json({ status: 'stopped' });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

/**
 * GET /status — Engine status with live logs
 */
simulatorRoutes.get('/status', (c) => {
  try {
    const status = getEngine().getStatus();
    return c.json(status);
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

/**
 * GET /results/:runId — Full results for a completed run
 */
simulatorRoutes.get('/results/:runId', (c) => {
  try {
    const runId = c.req.param('runId');
    const run = getEngine().getRunResults(runId);

    if (!run) {
      return c.json({ error: `Run not found: ${runId}` }, 404);
    }

    return c.json(run);
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

/**
 * GET /history — Past run summaries
 */
simulatorRoutes.get('/history', (c) => {
  try {
    const history = getEngine().getHistory();
    return c.json({ history });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

