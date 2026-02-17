/**
 * Trading Simulator — Structured Logger
 *
 * Collects log entries with levels, agent attribution, and optional TX links.
 * Also writes to console for server-side debugging.
 */

import type { LogEntry } from './types.js';

const CHIPNET_EXPLORER = 'https://chipnet.chaingraph.cash/tx';

export class SimulatorLogger {
  private entries: LogEntry[] = [];
  private maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  private add(entry: LogEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(-this.maxEntries);
    }

    // Also log to console
    const prefix = entry.agent ? `[Sim:${entry.agent}]` : '[Sim]';
    const stepInfo = entry.step ? ` (${entry.step})` : '';
    const txInfo = entry.txid ? ` TX: ${entry.txid.slice(0, 12)}...` : '';
    const icon = {
      info: 'ℹ️',
      warn: '⚠️',
      error: '❌',
      debug: '🔍',
      success: '✅',
    }[entry.level];

    console.log(`${icon} ${prefix}${stepInfo} ${entry.message}${txInfo}`);
    if (entry.data && entry.level === 'error') {
      console.log('   Data:', JSON.stringify(entry.data, null, 2));
    }
  }

  info(message: string, opts?: Partial<LogEntry>): void {
    this.add({ timestamp: new Date(), level: 'info', message, ...opts });
  }

  warn(message: string, opts?: Partial<LogEntry>): void {
    this.add({ timestamp: new Date(), level: 'warn', message, ...opts });
  }

  error(message: string, opts?: Partial<LogEntry>): void {
    this.add({ timestamp: new Date(), level: 'error', message, ...opts });
  }

  debug(message: string, opts?: Partial<LogEntry>): void {
    this.add({ timestamp: new Date(), level: 'debug', message, ...opts });
  }

  success(message: string, opts?: Partial<LogEntry>): void {
    this.add({ timestamp: new Date(), level: 'success', message, ...opts });
  }

  /** Get last N entries */
  getEntries(limit = 200): LogEntry[] {
    return this.entries.slice(-limit);
  }

  /** Get all entries */
  getAllEntries(): LogEntry[] {
    return [...this.entries];
  }

  /** Clear all entries */
  clear(): void {
    this.entries = [];
  }

  /** Get entry count */
  get count(): number {
    return this.entries.length;
  }

  /** Format a txid as a chipnet explorer link */
  static explorerLink(txid: string): string {
    return `${CHIPNET_EXPLORER}/${txid}`;
  }
}
