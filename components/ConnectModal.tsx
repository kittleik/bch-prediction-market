import React, { useState } from 'react';
import { X, Wallet, ExternalLink, Loader2, Copy, Check, ChevronRight, ArrowLeft } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import Button from './Button';
import type { ConnectionStatus } from '@riftenlabs/riften-connect';

type ConnectView = 'choose' | 'walletconnect' | 'riften';

interface ConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  isConnecting: boolean;
  error: string | null;
  onConnect: () => void;
  onConnectRiften: () => void;
  pairingUri: string | null;
  connectionMethod: 'walletconnect' | 'riften' | null;
  riftenStatus: ConnectionStatus;
}

const riftenStatusLabel: Record<ConnectionStatus, string> = {
  disconnected: 'Disconnected',
  connecting: 'Connecting to relay...',
  connected: 'Connected, exchanging keys...',
  key_exchanged: 'Key exchanged, waiting for wallet...',
  wallet_ready: 'Connected!',
  reconnecting: 'Reconnecting...',
};

const ConnectModal: React.FC<ConnectModalProps> = ({ 
  isOpen, 
  onClose, 
  isConnecting,
  error,
  onConnect,
  onConnectRiften,
  pairingUri,
  connectionMethod,
  riftenStatus,
}) => {
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<ConnectView>('choose');

  // Reset view when modal opens
  React.useEffect(() => {
    if (isOpen) setView('choose');
  }, [isOpen]);

  const handleCopyUri = async () => {
    if (pairingUri) {
      await navigator.clipboard.writeText(pairingUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleCashonize = () => {
    setView('walletconnect');
    onConnect();
  };

  const handleCauldron = () => {
    setView('riften');
    onConnectRiften();
  };

  if (!isOpen) return null;

  const showingQR = pairingUri && (view === 'walletconnect' || view === 'riften');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <div 
        className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      />

      <div className="relative bg-market-card border border-slate-700 rounded-2xl w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
        
        {/* Header */}
        <div className="flex justify-between items-center p-5 border-b border-slate-700/50 bg-slate-800/30">
          <div className="flex items-center gap-2">
            {view !== 'choose' && (
              <button
                onClick={() => setView('choose')}
                className="text-slate-400 hover:text-white transition-colors mr-1"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Wallet className="text-bch-green" size={20} />
              {view === 'choose' ? 'Connect Wallet' : view === 'riften' ? 'Cauldron Wallet' : 'Cashonize'}
            </h2>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          
          {/* Error */}
          {error && (
            <div className="bg-rose-900/20 border border-rose-800/50 rounded-lg p-3">
              <p className="text-rose-400 text-sm">{error}</p>
            </div>
          )}

          {/* ============================================================ */}
          {/* VIEW: Choose Wallet */}
          {/* ============================================================ */}
          {view === 'choose' && (
            <>
              <p className="text-slate-400 text-sm">
                Connect your Bitcoin Cash wallet to start trading.
              </p>

              <div className="space-y-3">
                {/* Cauldron Wallet — Riften Connect */}
                <button
                  onClick={handleCauldron}
                  disabled={isConnecting}
                  className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-slate-600 rounded-xl p-4 transition-all group disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <img src="/images/cauldron-logo.png" alt="Cauldron Wallet" className="w-10 h-10 rounded-lg" />
                      <div className="text-left">
                        <p className="text-white font-semibold">Cauldron Wallet</p>
                        <p className="text-slate-500 text-xs">Connect via Riften Relay</p>
                      </div>
                    </div>
                    <ChevronRight className="text-slate-500 group-hover:text-slate-300 transition-colors" size={20} />
                  </div>
                </button>

                {/* Cashonize — WalletConnect */}
                <button
                  onClick={handleCashonize}
                  disabled={isConnecting}
                  className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-slate-600 rounded-xl p-4 transition-all group disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <img src="/images/cashonize-logo.png" alt="Cashonize" className="w-10 h-10 rounded-lg" />
                      <div className="text-left">
                        <p className="text-white font-semibold">Cashonize</p>
                        <p className="text-slate-500 text-xs">Connect with WalletConnect</p>
                      </div>
                    </div>
                    <ChevronRight className="text-slate-500 group-hover:text-slate-300 transition-colors" size={20} />
                  </div>
                </button>
              </div>

              {/* How it works */}
              <div className="pt-4 border-t border-slate-700/50 space-y-3">
                <p className="text-slate-500 text-xs uppercase tracking-wider font-semibold">How it works</p>
                <Step n={1} title="Choose a wallet" desc="Select your preferred BCH wallet above" />
                <Step n={2} title="Scan QR code" desc="Scan with your mobile wallet or paste the link" />
                <Step n={3} title="Start trading" desc="Place orders and sign transactions" />
              </div>
            </>
          )}

          {/* ============================================================ */}
          {/* VIEW: QR Code (both WalletConnect and Riften) */}
          {/* ============================================================ */}
          {showingQR && (
            <div className="space-y-4">
              <p className="text-slate-400 text-sm text-center">
                {view === 'riften'
                  ? 'Scan this QR code with Cauldron Wallet'
                  : 'Scan this QR code with your BCH wallet'}
              </p>
              
              <div className="flex justify-center">
                <div className="bg-white p-4 rounded-xl">
                  <QRCodeSVG 
                    value={pairingUri!} 
                    size={200}
                    level="M"
                    includeMargin={false}
                  />
                </div>
              </div>

              {/* Status */}
              <div className="flex items-center justify-center gap-2 text-slate-400 text-sm">
                <Loader2 className="animate-spin" size={16} />
                <span>
                  {view === 'riften' ? riftenStatusLabel[riftenStatus] : 'Waiting for wallet connection...'}
                </span>
              </div>

              {/* Copy URI */}
              <button
                onClick={handleCopyUri}
                className="w-full flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg py-2.5 text-sm text-slate-300 transition-colors"
              >
                {copied ? (
                  <><Check size={16} className="text-bch-green" /> Copied!</>
                ) : (
                  <><Copy size={16} /> Copy connection link</>
                )}
              </button>

              {/* Deep link for Riften (mobile) */}
              {view === 'riften' && pairingUri && (
                <a
                  href={pairingUri}
                  className="w-full flex items-center justify-center gap-2 bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/30 rounded-lg py-2.5 text-sm text-purple-300 transition-colors"
                >
                  <ExternalLink size={16} />
                  Open in Cauldron Wallet
                </a>
              )}
            </div>
          )}

          {/* Supported wallets footer */}
          <div className="pt-4 border-t border-slate-700/50">
            <p className="text-slate-500 text-xs uppercase tracking-wider font-semibold mb-3">Supported wallets</p>
            <div className="flex items-center gap-4">
              <a href="https://cauldron.quest" target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-2 text-slate-400 hover:text-white text-sm transition-colors">
                <img src="/images/cauldron-logo.png" alt="Cauldron" className="w-4 h-4 rounded" />
                Cauldron <ExternalLink size={12} className="text-slate-500" />
              </a>
              <a href="https://cashonize.com" target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-2 text-slate-400 hover:text-white text-sm transition-colors">
                <img src="/images/cashonize-logo.png" alt="Cashonize" className="w-4 h-4 rounded" />
                Cashonize <ExternalLink size={12} className="text-slate-500" />
              </a>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-700/50 bg-slate-800/30 flex justify-end">
          <Button onClick={onClose} variant="secondary">Cancel</Button>
        </div>
      </div>
    </div>
  );
};

// Helper component
const Step: React.FC<{ n: number; title: string; desc: string }> = ({ n, title, desc }) => (
  <div className="flex items-start gap-3 text-sm">
    <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center flex-shrink-0 mt-0.5">
      <span className="text-xs text-bch-green font-bold">{n}</span>
    </div>
    <div>
      <p className="text-slate-300">{title}</p>
      <p className="text-slate-500 text-xs">{desc}</p>
    </div>
  </div>
);

export default ConnectModal;
