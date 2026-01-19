/**
 * BCH Prediction Market - Order Signing Hook
 * 
 * Custom hook for creating and signing orders via WalletConnect.
 */

import { useCallback, useState } from 'react';
import { useWallet, SignMessageParams } from './WalletContext';
import { encodeOrderMessage, Order, OrderSide, OrderType, OrderTokenType, OrderStatus } from '../sdk/types';

// =============================================================================
// Types
// =============================================================================

export interface CreateOrderParams {
  marketId: string;
  tokenCategory: string;  // Market's token category (hex)
  tokenType: OrderTokenType;
  side: OrderSide;
  amount: bigint;
  price: bigint;          // Price in sats per token (e.g., 50000 = $0.50)
  orderType?: OrderType;
  expiry?: bigint;        // Unix timestamp
}

export interface SignedOrder extends Order {
  marketId: string;
  /** Public key as hex string (from WalletConnect) */
  makerPk?: string;
}

export interface UseOrderSigningResult {
  createAndSignOrder: (params: CreateOrderParams) => Promise<SignedOrder>;
  isSigningOrder: boolean;
  signingError: string | null;
}

// =============================================================================
// Nonce Generation
// =============================================================================

let nonceCounter = 0;

/**
 * Generate a unique nonce for orders
 * Combines timestamp with counter for uniqueness
 */
function generateNonce(): bigint {
  nonceCounter++;
  const timestamp = BigInt(Date.now());
  const counter = BigInt(nonceCounter % 1000);
  return timestamp * 1000n + counter;
}

// =============================================================================
// Hook
// =============================================================================

export function useOrderSigning(): UseOrderSigningResult {
  const { isConnected, address, signMessage } = useWallet();
  const [isSigningOrder, setIsSigningOrder] = useState(false);
  const [signingError, setSigningError] = useState<string | null>(null);

  const createAndSignOrder = useCallback(async (params: CreateOrderParams): Promise<SignedOrder> => {
    if (!isConnected || !address) {
      throw new Error('Wallet not connected');
    }

    setIsSigningOrder(true);
    setSigningError(null);

    try {
      // Generate nonce and calculate expiry (default: 1 hour)
      const nonce = generateNonce();
      const expiry = params.expiry ?? BigInt(Math.floor(Date.now() / 1000) + 3600);

      // Create order object (without signature yet)
      const orderData: Omit<Order, 'signature' | 'status' | 'filledAmount'> = {
        maker: address,
        tokenCategory: params.tokenCategory,
        tokenType: params.tokenType,
        side: params.side,
        orderType: params.orderType ?? OrderType.Limit,
        amount: params.amount,
        price: params.price,
        nonce,
        expiry,
      };

      // Encode order message for signing
      const orderMessage = encodeOrderMessage(orderData);
      
      // Request wallet signature
      const signParams: SignMessageParams = {
        message: orderMessage,
        address: address,
      };

      console.log('[OrderSigning] Requesting signature for order...');
      const signResult = await signMessage(signParams);
      
      console.log('[OrderSigning] Sign result:', JSON.stringify(signResult));
      console.log('[OrderSigning] Signature:', signResult.signature);
      console.log('[OrderSigning] PublicKey:', signResult.publicKey);
      
      // Create complete signed order
      const signedOrder: SignedOrder = {
        ...orderData,
        signature: signResult.signature,
        status: OrderStatus.Open,
        filledAmount: 0n,
        marketId: params.marketId,
        // Store public key if available (from WalletConnect)
        makerPk: signResult.publicKey,
      };

      console.log('[OrderSigning] Order signed successfully, signature length:', signedOrder.signature?.length);
      return signedOrder;

    } catch (error: any) {
      console.error('[OrderSigning] Failed to sign order:', error);
      setSigningError(error.message || 'Failed to sign order');
      throw error;
    } finally {
      setIsSigningOrder(false);
    }
  }, [isConnected, address, signMessage]);

  return {
    createAndSignOrder,
    isSigningOrder,
    signingError,
  };
}

// =============================================================================
// Order Submission API
// =============================================================================

const ORDER_BOOK_API = import.meta.env.VITE_ORDERBOOK_API || 'http://localhost:3003';

/**
 * Submit a signed order to the order book API
 */
export async function submitOrder(order: SignedOrder): Promise<{ success: boolean; orderId?: string; error?: string }> {
  try {
    const response = await fetch(`${ORDER_BOOK_API}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        marketId: order.marketId,
        maker: order.maker,
        tokenCategory: order.tokenCategory,
        tokenType: order.tokenType,
        side: order.side,
        orderType: order.orderType,
        amount: order.amount.toString(),
        price: order.price.toString(),
        nonce: order.nonce.toString(),
        expiry: order.expiry.toString(),
        signature: order.signature,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      return { success: false, error: data.error || 'Failed to submit order' };
    }

    return { success: true, orderId: data.orderId };
  } catch (error: any) {
    console.error('[OrderSigning] Failed to submit order:', error);
    return { success: false, error: error.message || 'Network error' };
  }
}

