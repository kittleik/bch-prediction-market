import React from 'react';
import { X, Wallet, Smartphone, Laptop, ExternalLink, Loader2, Copy, Check } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import Button from './Button';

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

              {/* WalletConnect Button */}
              <button
                onClick={onConnect}
                disabled={isConnecting}
                className="w-full bg-slate-800 hover:bg-slate-700 border border-slate-700 hover:border-slate-600 rounded-xl p-4 transition-all group disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    {/* WalletConnect Logo */}
                    <div className="w-10 h-10 rounded-lg bg-[#3396FF] flex items-center justify-center">
                      <svg width="24" height="24" viewBox="0 0 512 512" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <path d="M169.209 184.531C217.142 136.598 294.858 136.598 342.791 184.531L348.559 190.299C350.655 192.395 350.655 195.8 348.559 197.896L320.267 226.188C319.219 227.236 317.517 227.236 316.469 226.188L308.603 218.322C274.758 184.478 237.242 184.478 203.397 218.322L194.809 226.909C193.761 227.957 192.059 227.957 191.011 226.909L162.72 198.617C160.624 196.521 160.624 193.116 162.72 191.02L169.209 184.531ZM384.603 226.188L409.87 251.455C411.966 253.551 411.966 256.956 409.87 259.052L314.213 354.709C312.117 356.805 308.712 356.805 306.616 354.709L239.397 287.49C238.873 286.966 238.022 286.966 237.498 287.49L170.279 354.709C168.183 356.805 164.778 356.805 162.682 354.709L66.1301 259.052C64.0341 256.956 64.0341 253.551 66.1301 251.455L91.3972 226.188C93.4932 224.092 96.8982 224.092 98.9942 226.188L166.213 293.407C166.737 293.931 167.588 293.931 168.112 293.407L235.331 226.188C237.427 224.092 240.832 224.092 242.928 226.188C242.928 226.188 242.928 226.188 242.928 226.188L310.147 293.407C310.671 293.931 311.522 293.931 312.046 293.407L379.265 226.188C381.102 224.092 384.507 224.092 384.603 226.188Z" fill="white"/>
                      </svg>
                    </div>
                    <div className="text-left">
                      <p className="text-white font-semibold">WalletConnect</p>
                      <p className="text-slate-500 text-xs">Paytaca, Electron Cash, etc.</p>
                    </div>
                  </div>
                  
                  {isConnecting ? (
                    <Loader2 className="text-bch-green animate-spin" size={20} />
                  ) : (
                    <ExternalLink className="text-slate-500 group-hover:text-slate-300 transition-colors" size={18} />
                  )}
                </div>
              </button>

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
                href="https://paytaca.com" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-slate-400 hover:text-white text-sm transition-colors"
              >
                <Smartphone size={14} />
                Paytaca
              </a>
              <a 
                href="https://electroncash.org" 
                target="_blank" 
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-slate-400 hover:text-white text-sm transition-colors"
              >
                <Laptop size={14} />
                Electron Cash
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
