import React, { useState } from 'react';
import { X, Coins, Loader2, ExternalLink, ArrowRight, CheckCircle2 } from 'lucide-react';
import Button from './Button';

interface FaucetModalProps {
  isOpen: boolean;
  onClose: () => void;
  onClaim: () => Promise<{ success: boolean; txid?: string; message?: string }>;
}

const FaucetModal: React.FC<FaucetModalProps> = ({
  isOpen,
  onClose,
  onClaim,
}) => {
  const [isClaiming, setIsClaiming] = useState(false);
  const [claimResult, setClaimResult] = useState<{
    success: boolean;
    txid?: string;
    message?: string;
  } | null>(null);

  const handleClaim = async () => {
    setIsClaiming(true);
    setClaimResult(null);
    try {
      const result = await onClaim();
      setClaimResult(result);
      if (result.success) {
        // Auto-close after 3 seconds on success
        setTimeout(() => {
          onClose();
          setClaimResult(null);
        }, 3000);
      }
    } catch (err: any) {
      setClaimResult({
        success: false,
        message: err.message || 'Failed to claim',
      });
    }
    setIsClaiming(false);
  };

  const handleClose = () => {
    if (!isClaiming) {
      onClose();
      setClaimResult(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={handleClose}
      />

      {/* Modal Content */}
      <div className="relative bg-market-card border border-slate-700 rounded-2xl w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
        {/* Header */}
        <div className="flex justify-between items-center p-5 border-b border-slate-700/50 bg-slate-800/30">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Coins className="text-amber-400" size={20} />
            Get MUSD
          </h2>
          <button
            onClick={handleClose}
            className="text-slate-400 hover:text-white transition-colors"
            disabled={isClaiming}
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-5">
          {/* Success State */}
          {claimResult?.success ? (
            <div className="text-center py-6">
              <div className="w-16 h-16 bg-bch-green/20 rounded-full flex items-center justify-center mx-auto mb-4">
                <CheckCircle2 className="text-bch-green" size={32} />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">Success!</h3>
              <p className="text-slate-400 mb-4">
                1000 tMUSD has been sent to your wallet.
              </p>
              {claimResult.txid && (
                <a
                  href={`https://chipnet.chaingraph.cash/tx/${claimResult.txid}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm text-bch-green hover:underline"
                >
                  View transaction
                  <ExternalLink size={14} />
                </a>
              )}
            </div>
          ) : (
            <>
              {/* Info Section */}
              <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-4 mb-5">
                <h3 className="text-sm font-semibold text-white mb-2">
                  What is MUSD?
                </h3>
                <p className="text-sm text-slate-400 leading-relaxed">
                  MUSD is a decentralized stablecoin on Bitcoin Cash backed by BCH collateral.
                  BCH Predict uses MUSD to place orders and buy outcome tokens.
                </p>
              </div>

              {/* Testnet Faucet */}
              <div className="bg-gradient-to-r from-amber-500/10 to-orange-500/10 border border-amber-500/30 rounded-xl p-4 mb-5">
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-amber-500/20 rounded-lg">
                    <Coins className="text-amber-400" size={20} />
                  </div>
                  <div className="flex-1">
                    <h3 className="text-sm font-semibold text-amber-400 mb-1">
                      Testnet Faucet
                    </h3>
                    <p className="text-sm text-slate-400 mb-3">
                      Get free test MUSD (tMUSD) for trying out the platform on Chipnet.
                    </p>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleClaim}
                      disabled={isClaiming}
                      className="w-full justify-center gap-2"
                    >
                      {isClaiming ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          Sending...
                        </>
                      ) : (
                        <>
                          Send 1000 tMUSD
                          <ArrowRight size={16} />
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>

              {/* Error Message */}
              {claimResult && !claimResult.success && (
                <div className="bg-rose-500/10 border border-rose-500/30 rounded-lg p-3 mb-4">
                  <p className="text-sm text-rose-400">
                    {claimResult.message || 'Failed to claim. Please try again.'}
                  </p>
                </div>
              )}

              {/* Mainnet Info (Placeholder for future) */}
              <div className="border-t border-slate-700/50 pt-4">
                <p className="text-xs text-slate-500 text-center">
                  On mainnet, you can acquire MUSD by{' '}
                  <a
                    href="https://v1.moria.money/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-bch-green hover:underline"
                  >
                    minting directly
                  </a>
                  {' '}or swapping on{' '}
                  <a
                    href="https://app.cauldron.quest/swap/b38a33f750f84c5c169a6f23cb873e6e79605021585d4f3408789689ed87f366"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-bch-green hover:underline"
                  >
                    Cauldron DEX
                  </a>
                  .
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default FaucetModal;
