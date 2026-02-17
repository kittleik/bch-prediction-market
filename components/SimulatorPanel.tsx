/**
 * Trading Simulator Panel
 *
 * Collapsible panel for the Playground page.
 * Controls scenario execution and displays live logs, assertions, and agent state.
 * Polls GET /simulator/status every 2s while a scenario is running.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Play,
  Square,
  Check,
  X,
  Clock,
  Loader2,
  AlertTriangle,
  User,
} from 'lucide-react';

const COORDINATOR_URL =
  typeof window !== 'undefined'
    ? (import.meta as any).env?.VITE_COORDINATOR_API || 'http://localhost:3002'
    : 'http://localhost:3002';

const POLL_INTERVAL_MS = 2000;

// =============================================================================
// Types (mirrors server types)
// =============================================================================

interface ScenarioDef {
  id: string;
  name: string;
  description: string;
  agentCount: number;
  estimatedDuration: string;
  tags: string[];
}

interface LogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug' | 'success';
  agent?: string;
  step?: string;
  message: string;
  txid?: string;
}

interface AssertionResult {
  name: string;
  status: 'pending' | 'passed' | 'failed';
  message?: string;
}

interface AgentSummary {
  id: string;
  name: string;
  address: string;
  musdBalance: string;
  bchBalance: string;
  orderCount: number;
}

interface StepResult {
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
}

interface SimulatorRun {
  id: string;
  scenarioId: string;
  scenarioName: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  startedAt: string;
  completedAt?: string;
  agents: AgentSummary[];
  steps: StepResult[];
  assertions: AssertionResult[];
  logs: LogEntry[];
  error?: string;
}

interface SimulatorStatus {
  status: 'idle' | 'running' | 'stopping' | 'completed' | 'error';
  currentRun: SimulatorRun | null;
  historyCount: number;
}

// =============================================================================
// Component
// =============================================================================

export default function SimulatorPanel() {
  const [expanded, setExpanded] = useState(false);
  const [scenarios, setScenarios] = useState<ScenarioDef[]>([]);
  const [selectedScenario, setSelectedScenario] = useState('');
  const [status, setStatus] = useState<SimulatorStatus | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logEndRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Load scenarios on mount
  useEffect(() => {
    loadScenarios();
  }, []);

  // Auto-poll when running
  useEffect(() => {
    if (status?.status === 'running') {
      pollRef.current = setInterval(pollStatus, POLL_INTERVAL_MS);
      return () => {
        if (pollRef.current) clearInterval(pollRef.current);
      };
    } else {
      if (pollRef.current) clearInterval(pollRef.current);
    }
  }, [status?.status]);

  // Auto-scroll logs
  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [status?.currentRun?.logs?.length]);

  const loadScenarios = async () => {
    try {
      const resp = await fetch(`${COORDINATOR_URL}/simulator/scenarios`);
      const data = await resp.json();
      setScenarios(data.scenarios || []);
      if (data.scenarios?.length > 0 && !selectedScenario) {
        setSelectedScenario(data.scenarios[0].id);
      }
    } catch {
      // Coordinator may not be running yet
    }
  };

  const pollStatus = useCallback(async () => {
    try {
      const resp = await fetch(`${COORDINATOR_URL}/simulator/status`);
      const data: SimulatorStatus = await resp.json();
      setStatus(data);
    } catch {
      // ignore poll errors
    }
  }, []);

  const handleStart = async () => {
    if (!selectedScenario) return;
    setError(null);
    setIsStarting(true);

    try {
      const resp = await fetch(`${COORDINATOR_URL}/simulator/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenarioId: selectedScenario }),
      });

      if (!resp.ok) {
        const err = await resp.json();
        throw new Error(err.error || 'Failed to start');
      }

      // Immediately poll to get the running status
      await pollStatus();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsStarting(false);
    }
  };

  const handleStop = async () => {
    try {
      await fetch(`${COORDINATOR_URL}/simulator/stop`, { method: 'POST' });
      await pollStatus();
    } catch {
      // ignore
    }
  };

  const isRunning = status?.status === 'running';
  const run = status?.currentRun;
  const selectedDef = scenarios.find((s) => s.id === selectedScenario);

  // Progress
  const completedSteps = run?.steps.filter(
    (s) => s.status === 'completed' || s.status === 'failed',
  ).length ?? 0;
  const totalSteps = run?.steps.length ?? 0;
  const currentStep = run?.steps.find((s) => s.status === 'running');

  return (
    <div className="mb-6 bg-slate-800/50 border border-slate-700 rounded-xl overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-slate-700/30 transition-colors"
      >
        <div className="flex items-center gap-3">
          <Activity
            className={isRunning ? 'text-green-400 animate-pulse' : 'text-purple-400'}
            size={20}
          />
          <span className="font-medium text-white">Trading Simulator</span>
          {isRunning && (
            <span className="px-2 py-0.5 rounded-full text-xs bg-green-500/20 text-green-400">
              Running
            </span>
          )}
          {status?.status === 'completed' && (
            <span className="px-2 py-0.5 rounded-full text-xs bg-blue-500/20 text-blue-400">
              Completed
            </span>
          )}
          {status?.status === 'error' && (
            <span className="px-2 py-0.5 rounded-full text-xs bg-red-500/20 text-red-400">
              Failed
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronUp className="text-slate-400" size={18} />
        ) : (
          <ChevronDown className="text-slate-400" size={18} />
        )}
      </button>

      {/* Collapsible Body */}
      {expanded && (
        <div className="px-5 pb-5 space-y-4 border-t border-slate-700">
          {/* Controls */}
          <div className="flex items-center gap-3 pt-4">
            <select
              value={selectedScenario}
              onChange={(e) => setSelectedScenario(e.target.value)}
              disabled={isRunning}
              className="flex-1 bg-slate-900 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white disabled:opacity-50"
            >
              {scenarios.length === 0 && (
                <option value="">Loading scenarios...</option>
              )}
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            {!isRunning ? (
              <button
                onClick={handleStart}
                disabled={isStarting || !selectedScenario || scenarios.length === 0}
                className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-500 text-white rounded-lg text-sm font-medium disabled:opacity-50 transition-colors"
              >
                {isStarting ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Play size={16} />
                )}
                Start
              </button>
            ) : (
              <button
                onClick={handleStop}
                className="flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg text-sm font-medium transition-colors"
              >
                <Square size={16} />
                Stop
              </button>
            )}
          </div>

          {/* Scenario description */}
          {selectedDef && !run && (
            <p className="text-xs text-slate-400">{selectedDef.description}</p>
          )}

          {/* Error */}
          {error && (
            <div className="flex items-center gap-2 text-sm text-red-400 bg-red-500/10 rounded-lg px-3 py-2">
              <AlertTriangle size={14} />
              {error}
            </div>
          )}

          {/* Progress Bar */}
          {run && totalSteps > 0 && (
            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
                <span>
                  Step {completedSteps}/{totalSteps}
                  {currentStep && (
                    <span className="text-slate-300 ml-1">
                      — {currentStep.name}
                    </span>
                  )}
                </span>
                <span className="capitalize">{run.status}</span>
              </div>
              <div className="h-1.5 bg-slate-700 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 rounded-full ${
                    run.status === 'failed'
                      ? 'bg-red-500'
                      : run.status === 'completed'
                        ? 'bg-green-500'
                        : 'bg-purple-500'
                  }`}
                  style={{
                    width: `${totalSteps > 0 ? (completedSteps / totalSteps) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Assertions */}
          {run && run.assertions.length > 0 && (
            <div>
              <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
                Assertions
              </h4>
              <div className="space-y-1">
                {run.assertions.map((a, i) => (
                  <div key={i} className="flex items-center gap-2 text-sm">
                    {a.status === 'passed' && (
                      <Check size={14} className="text-green-400 shrink-0" />
                    )}
                    {a.status === 'failed' && (
                      <X size={14} className="text-red-400 shrink-0" />
                    )}
                    {a.status === 'pending' && (
                      <Clock size={14} className="text-slate-500 shrink-0" />
                    )}
                    <span
                      className={
                        a.status === 'passed'
                          ? 'text-green-300'
                          : a.status === 'failed'
                            ? 'text-red-300'
                            : 'text-slate-500'
                      }
                    >
                      {a.name}
                    </span>
                    {a.message && a.status === 'failed' && (
                      <span className="text-xs text-red-400/70 ml-1">
                        ({a.message})
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Agent Cards */}
          {run && run.agents.length > 0 && (
            <div>
              <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
                Agents
              </h4>
              <div className="grid grid-cols-2 gap-2">
                {run.agents.map((agent) => (
                  <div
                    key={agent.id}
                    className="bg-slate-900/50 border border-slate-700/50 rounded-lg p-3"
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <User size={12} className="text-purple-400" />
                      <span className="text-sm font-medium text-white">
                        {agent.name}
                      </span>
                    </div>
                    <div className="space-y-0.5 text-xs text-slate-400">
                      <div className="flex justify-between">
                        <span>MUSD</span>
                        <span className="text-slate-300 font-mono">
                          {formatMusd(agent.musdBalance)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>BCH</span>
                        <span className="text-slate-300 font-mono">
                          {Number(agent.bchBalance).toLocaleString()} sats
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Orders</span>
                        <span className="text-slate-300">{agent.orderCount}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Logs */}
          {run && run.logs.length > 0 && (
            <div>
              <h4 className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
                Logs ({run.logs.length})
              </h4>
              <div className="bg-slate-900 rounded-lg border border-slate-700/50 max-h-64 overflow-y-auto font-mono text-xs p-3 space-y-0.5">
                {run.logs.map((log, i) => (
                  <div key={i} className="flex gap-2">
                    <span className="shrink-0">{levelIcon(log.level)}</span>
                    {log.agent && (
                      <span className="text-purple-400 shrink-0">
                        [{log.agent}]
                      </span>
                    )}
                    <span className={levelColor(log.level)}>{log.message}</span>
                    {log.txid && (
                      <a
                        href={`https://chipnet.chaingraph.cash/tx/${log.txid}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400 hover:underline shrink-0"
                      >
                        TX
                      </a>
                    )}
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>
            </div>
          )}

          {/* Run Error */}
          {run?.error && (
            <div className="text-sm text-red-400 bg-red-500/10 rounded-lg px-3 py-2">
              {run.error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Helpers
// =============================================================================

function levelIcon(level: string): string {
  switch (level) {
    case 'success':
      return '\u2705';
    case 'error':
      return '\u274c';
    case 'warn':
      return '\u26a0\ufe0f';
    case 'debug':
      return '\ud83d\udd0d';
    default:
      return '\u2139\ufe0f';
  }
}

function levelColor(level: string): string {
  switch (level) {
    case 'success':
      return 'text-green-300';
    case 'error':
      return 'text-red-300';
    case 'warn':
      return 'text-amber-300';
    case 'debug':
      return 'text-slate-500';
    default:
      return 'text-slate-300';
  }
}

function formatMusd(raw: string): string {
  const n = BigInt(raw || '0');
  const whole = n / 1_000_000n;
  const frac = n % 1_000_000n;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`;
}
