import React from 'react';
import { X, Wallet, ExternalLink, Loader2, Copy, Check } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import Button from './Button';
import cashonizeLogo from '../src/img/cashonize_logo.png';
import cauldronLogo from '../src/img/cauldron_logo.png';

interface ConnectModalProps {
  isOpen: boolean;
  onClose: () => void;
  isConnecting: boolean;
  error: string | null;
  onConnect: () => void;
  pairingUri: string | null;
}

const ConnectModal: React.FC<ConnectModalProps> = ({ 
  isOpen, 
  onClose, 
  isConnecting,
  error,
  onConnect,
  pairingUri
}) => {
  const [copied, setCopied] = React.useState(false);

  const handleCopyUri = async () => {
    if (pairingUri) {
      await navigator.clipboard.writeText(pairingUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      />

      {/* Modal Content */}
      <div className="relative bg-market-card border border-slate-700 rounded-2xl w-full max-w-md shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
        
        {/* Header */}
        <div className="flex justify-between items-center p-5 border-b border-slate-700/50 bg-slate-800/30">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Wallet className="text-bch-green" size={20} />
            Connect Wallet
          </h2>
          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors"
            disabled={isConnecting}
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          
          {/* Error Message */}
          {error && (
            <div className="bg-rose-900/20 border border-rose-800/50 rounded-lg p-3">
              <p className="text-rose-400 text-sm">{error}</p>
            </div>
          )}

          {/* QR Code Display */}
          {pairingUri ? (
            <div className="space-y-4">
              <p className="text-slate-400 text-sm text-center">
                Scan this QR code with your BCH wallet
              </p>
              
              {/* QR Code */}
              <div className="flex justify-center">
                <div className="bg-white p-4 rounded-xl">
                  <QRCodeSVG 
                    value={pairingUri} 
                    size={200}
                    level="M"
                    includeMargin={false}
                  />
                </div>
              </div>

              {/* Waiting indicator */}
              <div className="flex items-center justify-center gap-2 text-slate-400 text-sm">
                <Loader2 className="animate-spin" size={16} />
                <span>Waiting for wallet connection...</span>
              </div>

              {/* Copy URI button */}
              <button
                onClick={handleCopyUri}
                className="w-full flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg py-2.5 text-sm text-slate-300 transition-colors"
              >
                {copied ? (
                  <>
                    <Check size={16} className="text-bch-green" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy size={16} />
                    Copy connection link
                  </>
                )}
              </button>
            </div>
          ) : (
            <>
              {/* Description */}
              <p className="text-slate-400 text-sm">
                Connect your Bitcoin Cash wallet to start trading on prediction markets.
              </p>

              {/* Wallet Options */}
              <div className="space-y-3">
                {/* Cashonize Button */}
                <button
                  onClick={onConnect}
                  disabled={isConnecting}
                  className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-slate-600 rounded-xl p-4 transition-all group disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <img src={cashonizeLogo} alt="Cashonize" className="w-10 h-10 rounded-lg" />
                      <div className="text-left">
                        <p className="text-white font-semibold">Cashonize</p>
                        <p className="text-slate-500 text-xs">Connect with WalletConnect</p>
                      </div>
                    </div>

                    {isConnecting ? (
                      <Loader2 className="text-bch-green animate-spin" size={20} />
                    ) : (
                      <ExternalLink className="text-slate-500 group-hover:text-slate-300 transition-colors" size={18} />
                    )}
                  </div>
                </button>

                {/* Cauldron Wallet Button */}
                <button
                  onClick={onConnect}
                  disabled={isConnecting}
                  className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-slate-600 rounded-xl p-4 transition-all group disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <img src={cauldronLogo} alt="Cauldron Wallet" className="w-10 h-10 rounded-lg" />
                      <div className="text-left">
                        <p className="text-white font-semibold">Cauldron Wallet</p>
                        <p className="text-slate-500 text-xs">Connect with WalletConnect</p>
                      </div>
                    </div>

                    {isConnecting ? (
                      <Loader2 className="text-bch-green animate-spin" size={20} />
                    ) : (
                      <ExternalLink className="text-slate-500 group-hover:text-slate-300 transition-colors" size={18} />
                    )}
                  </div>
                </button>
              </div>

              {/* How it works */}
              <div className="pt-4 border-t border-slate-700/50 space-y-3">
                <p className="text-slate-500 text-xs uppercase tracking-wider font-semibold">How it works</p>
                
                <div className="flex items-start gap-3 text-sm">
                  <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <span className="text-xs text-bch-green font-bold">1</span>
                  </div>
                  <div>
                    <p className="text-slate-300">Scan QR code</p>
                    <p className="text-slate-500 text-xs">On desktop, scan with your mobile wallet</p>
                  </div>
                </div>

                <div className="flex items-start gap-3 text-sm">
                  <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <span className="text-xs text-bch-green font-bold">2</span>
                  </div>
                  <div>
                    <p className="text-slate-300">Approve connection</p>
                    <p className="text-slate-500 text-xs">Confirm in your wallet app</p>
                  </div>
                </div>

                <div className="flex items-start gap-3 text-sm">
                  <div className="w-6 h-6 rounded-full bg-slate-800 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <span className="text-xs text-bch-green font-bold">3</span>
                  </div>
                  <div>
                    <p className="text-slate-300">Start trading</p>
                    <p className="text-slate-500 text-xs">Place orders and sign transactions</p>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Supported wallets */}
          <div className="pt-4 border-t border-slate-700/50">
            <p className="text-slate-500 text-xs uppercase tracking-wider font-semibold mb-3">Supported wallets</p>
            <div className="flex items-center gap-4">
              <a
                href="https://cashonize.com"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-slate-400 hover:text-white text-sm transition-colors"
              >
                <img src={cashonizeLogo} alt="Cashonize" className="w-4 h-4 rounded" />
                Cashonize
                <ExternalLink size={12} className="text-slate-500" />
              </a>
              <a
                href="https://www.cauldronwallet.com"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-slate-400 hover:text-white text-sm transition-colors"
              >
                <img src={cauldronLogo} alt="Cauldron" className="w-4 h-4 rounded" />
                Cauldron
                <ExternalLink size={12} className="text-slate-500" />
              </a>
            </div>
          </div>

        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-700/50 bg-slate-800/30 flex justify-end">
          <Button onClick={onClose} variant="secondary" disabled={isConnecting}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
};

export default ConnectModal;
