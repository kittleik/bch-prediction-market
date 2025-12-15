/**
 * MUSD (Moria USD) Configuration
 * 
 * Provides the MUSD token category for use across the application.
 * 
 * Configuration priority:
 * 1. MUSD_CATEGORY environment variable (for mainnet deployment)
 * 2. Fallback to scripts/tmusd-config.json (for chipnet testing)
 * 
 * The category is provided in two formats:
 * - Little-endian hex (for CashScript contracts)
 * - TXID format (for Electrum queries)
 */

import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Get the directory of this file
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Path to the tMUSD config file (relative to this file)
const TMUSD_CONFIG_PATH = join(__dirname, '../../scripts/tmusd-config.json');

/**
 * Reverse a hex string (for converting between LE and BE formats)
 */
function reverseHex(hex: string): string {
  const bytes = hex.match(/.{2}/g);
  if (!bytes) return hex;
  return bytes.reverse().join('');
}

/**
 * Load tMUSD config from the JSON file
 */
function loadTmusdConfig(): { category: string; categoryTxid: string; decimals: number } | null {
  try {
    if (!existsSync(TMUSD_CONFIG_PATH)) {
      return null;
    }
    const content = readFileSync(TMUSD_CONFIG_PATH, 'utf-8');
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/**
 * Get the MUSD category from environment or fallback to config file
 */
function getMusdCategory(): { category: string; categoryTxid: string; decimals: number } {
  // Check environment variable first
  const envCategory = process.env.MUSD_CATEGORY;
  
  if (envCategory) {
    // Environment variable is expected to be in TXID format (big-endian)
    // Convert to little-endian for contract use
    const category = reverseHex(envCategory);
    const decimals = parseInt(process.env.MUSD_DECIMALS || '6', 10);
    
    return {
      category,
      categoryTxid: envCategory,
      decimals,
    };
  }
  
  // Fallback to tMUSD config file
  const config = loadTmusdConfig();
  if (config) {
    return config;
  }
  
  // No configuration available
  throw new Error(
    'MUSD not configured. Either set MUSD_CATEGORY environment variable ' +
    'or run "npm run mint:tmusd" to create a test token.'
  );
}

// Load configuration on module import
let musdConfig: { category: string; categoryTxid: string; decimals: number };

try {
  musdConfig = getMusdCategory();
} catch (e) {
  // Configuration not available - will throw when accessed
  musdConfig = {
    category: '',
    categoryTxid: '',
    decimals: 6,
  };
}

/**
 * MUSD token category in little-endian hex format
 * Used for CashScript contract parameters
 */
export const MUSD_CATEGORY = musdConfig.category;

/**
 * MUSD token category in TXID format (big-endian)
 * Used for Electrum queries and UTXO filtering
 */
export const MUSD_CATEGORY_TXID = musdConfig.categoryTxid;

/**
 * MUSD decimal places (typically 6 for stablecoins)
 */
export const MUSD_DECIMALS = musdConfig.decimals;

/**
 * Get MUSD category as bytes for contract instantiation
 * Returns a Uint8Array suitable for CashScript contract parameters
 */
export function getMusdCategoryBytes(): Uint8Array {
  if (!MUSD_CATEGORY) {
    throw new Error(
      'MUSD not configured. Either set MUSD_CATEGORY environment variable ' +
      'or run "npm run mint:tmusd" to create a test token.'
    );
  }
  
  // Convert hex string to Uint8Array
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(MUSD_CATEGORY.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Check if MUSD is configured
 */
export function isMusdConfigured(): boolean {
  return !!MUSD_CATEGORY && MUSD_CATEGORY.length === 64;
}

/**
 * Format a raw MUSD amount for display (with decimals)
 */
export function formatMusd(rawAmount: bigint): string {
  const divisor = BigInt(10 ** MUSD_DECIMALS);
  const whole = rawAmount / divisor;
  const fraction = rawAmount % divisor;
  
  if (fraction === 0n) {
    return whole.toString();
  }
  
  const fractionStr = fraction.toString().padStart(MUSD_DECIMALS, '0').replace(/0+$/, '');
  return `${whole}.${fractionStr}`;
}

/**
 * Parse a display MUSD amount to raw units
 */
export function parseMusd(displayAmount: string): bigint {
  const [whole, fraction = ''] = displayAmount.split('.');
  const paddedFraction = fraction.padEnd(MUSD_DECIMALS, '0').slice(0, MUSD_DECIMALS);
  return BigInt(whole) * BigInt(10 ** MUSD_DECIMALS) + BigInt(paddedFraction);
}

// Log configuration on import (for debugging)
if (MUSD_CATEGORY) {
  console.log(`[MUSD Config] Category: ${MUSD_CATEGORY_TXID} (${MUSD_DECIMALS} decimals)`);
}

