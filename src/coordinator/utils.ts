/**
 * Coordinator Utilities
 *
 * Utility functions used by the coordinator server.
 */

import {
  decodeCashAddress,
  encodeCashAddress,
  CashAddressType,
} from '@bitauth/libauth';
import type { StoredMarket } from './types.js';
import { ORDERBOOK_URL } from './state.js';

/**
 * Ensure address has proper network prefix
 */
export function ensurePrefixGlobal(addr: string): string {
  if (!addr.includes(':')) {
    // Address missing prefix - add bchtest: for chipnet
    return `bchtest:${addr}`;
  }
  return addr;
}

/**
 * Convert a regular BCH address to a token-aware address
 * Regular: bchtest:q... (p2pkh) or bchtest:p... (p2sh)
 * Token:   bchtest:z... (p2pkhWithTokens) or bchtest:r... (p2shWithTokens)
 *
 * If already a token address, returns unchanged.
 */
export function toTokenAddress(address: string): string {
  const decoded = decodeCashAddress(address);
  if (typeof decoded === 'string') {
    throw new Error(`Invalid address: ${decoded}`);
  }

  // If already a token-aware address, return as-is
  if (decoded.type === CashAddressType.p2pkhWithTokens ||
      decoded.type === CashAddressType.p2shWithTokens) {
    return address;
  }

  // Determine the network prefix
  let prefix: 'bchtest' | 'bitcoincash';
  if (address.startsWith('bchtest:')) {
    prefix = 'bchtest';
  } else if (address.startsWith('bitcoincash:')) {
    prefix = 'bitcoincash';
  } else {
    throw new Error('Unknown address prefix');
  }

  // Re-encode with token-aware type
  const tokenType = decoded.type === CashAddressType.p2pkh
    ? CashAddressType.p2pkhWithTokens
    : CashAddressType.p2shWithTokens;

  const result = encodeCashAddress({
    prefix,
    type: tokenType,
    payload: decoded.payload,
  });

  if (typeof result === 'string') {
    throw new Error(`Failed to encode token address: ${result}`);
  }

  return result.address;
}

/**
 * Reverse a hex string (convert between big-endian and little-endian)
 * Used to convert token category txid (BE) to contract format (LE)
 */
export function reverseHex(hex: string): string {
  const bytes = hex.match(/.{2}/g);
  if (!bytes) return hex;
  return bytes.reverse().join('');
}

/**
 * Alias for reverseHex (same functionality)
 */
export function reverseBytesHex(hex: string): string {
  return hex.match(/.{2}/g)?.reverse().join('') || hex;
}

/**
 * Register a market with the order book server
 * Supports both pending and active markets
 */
export async function registerWithOrderBook(market: StoredMarket): Promise<boolean> {
  try {
    const payload: Record<string, any> = {
      marketId: market.id,
      question: market.question, // Include question for database storage
      status: market.status, // 'pending' or 'active'
    };

    // Add active market fields if available
    if (market.status === 'active') {
      payload.contractAddress = market.contractAddress;
      payload.yesCategory = market.yesCategory;
      payload.noCategory = market.noCategory;
      payload.yesCategoryTxid = market.yesCategoryTxid;
      payload.noCategoryTxid = market.noCategoryTxid;
    }

    // Add linked market fields if available
    if (market.isPartOfGroup) {
      payload.isPartOfGroup = market.isPartOfGroup;
      payload.groupId = market.groupId;
      payload.groupName = market.groupName;
      payload.totalOutcomes = market.totalOutcomes;
      payload.linkedOutcomeIndex = market.linkedOutcomeIndex;
    }

    // Add category/metadata fields if available
    if (market.category) {
      payload.category = market.category;
      payload.subcategory = market.subcategory;
      payload.description = market.description;
      payload.resolutionDate = market.resolutionDate;
      payload.resolutionCriteria = market.resolutionCriteria;
    }

    const response = await fetch(`${ORDERBOOK_URL}/markets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      console.log(`[Coordinator] Market registered with order book (${market.status}): ${market.id}`);
      return true;
    } else {
      console.warn(`[Coordinator] Failed to register with order book:`, await response.text());
      return false;
    }
  } catch (error) {
    console.warn(`[Coordinator] Order book not available for registration`);
    return false;
  }
}
