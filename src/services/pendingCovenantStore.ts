/**
 * Pending Covenant Store
 *
 * Persists covenant lock data to localStorage as a safety net.
 * If the site crashes between lock TX broadcast and order submission,
 * the user can find and cancel orphaned covenants from the Portfolio page.
 */

export interface PendingCovenant {
  lockTxid: string;
  lockVout: number;
  covenantAddress: string;
  covenantType: 'buy' | 'sell';
  covenantParams: {
    makerPkh: string;
    tokenCategory: string;
    pricePerToken: string;
    makerTokenPkh?: string;
    makerMusdPkh?: string;
    musdCategory: string;
    coordinatorPkh: string;
  };
  marketId: string;
  marketQuestion?: string;
  tokenType: 'YES' | 'NO';
  amount: string;
  musdLocked?: string;
  timestamp: number;
  source?: 'localStorage' | 'on-chain';
}

const STORAGE_PREFIX = 'pending_covenants_';

function getKey(address: string): string {
  return `${STORAGE_PREFIX}${address}`;
}

/** Get all pending covenants for a user address */
export function getPendingCovenants(address: string): PendingCovenant[] {
  try {
    const raw = localStorage.getItem(getKey(address));
    if (!raw) return [];
    return JSON.parse(raw) as PendingCovenant[];
  } catch {
    return [];
  }
}

/** Save a new pending covenant (called immediately after lock TX broadcast) */
export function savePendingCovenant(address: string, covenant: PendingCovenant): void {
  try {
    const existing = getPendingCovenants(address);
    // Avoid duplicates
    const filtered = existing.filter(
      c => !(c.lockTxid === covenant.lockTxid && c.lockVout === covenant.lockVout)
    );
    filtered.push(covenant);
    localStorage.setItem(getKey(address), JSON.stringify(filtered));
    console.log(`[PendingCovenantStore] Saved covenant ${covenant.lockTxid}:${covenant.lockVout}`);
  } catch (err) {
    console.error('[PendingCovenantStore] Failed to save:', err);
  }
}

/** Remove a pending covenant (called after successful order submission or cancel) */
export function removePendingCovenant(address: string, lockTxid: string, lockVout: number): void {
  try {
    const existing = getPendingCovenants(address);
    const filtered = existing.filter(
      c => !(c.lockTxid === lockTxid && c.lockVout === lockVout)
    );
    if (filtered.length === 0) {
      localStorage.removeItem(getKey(address));
    } else {
      localStorage.setItem(getKey(address), JSON.stringify(filtered));
    }
    console.log(`[PendingCovenantStore] Removed covenant ${lockTxid}:${lockVout}`);
  } catch (err) {
    console.error('[PendingCovenantStore] Failed to remove:', err);
  }
}

/** Get count of pending covenants (for badge/banner display) */
export function getPendingCovenantCount(address: string): number {
  return getPendingCovenants(address).length;
}
