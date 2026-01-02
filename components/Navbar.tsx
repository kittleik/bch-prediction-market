import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Button from './Button';
import ConnectModal from './ConnectModal';
import FaucetModal from './FaucetModal';
import PortfolioDropdown from './PortfolioDropdown';
import { Menu, Zap, Wallet, LogOut, ChevronDown, Copy, Check, Beaker, Coins, Briefcase } from 'lucide-react';
import { useWallet } from '../src/wallet';
import { claimMusd } from '../src/services/coordinatorApi';

const NavLinks: React.FC = () => {
  const location = useLocation();
  const { isConnected } = useWallet();

  const links = [
    { to: '/', label: 'Markets' },
    { to: '/playground', label: 'Playground', icon: Beaker },
    ...(isConnected ? [{ to: '/portfolio', label: 'Portfolio', icon: Briefcase }] : []),
  ];

  return (
    <div className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
      {links.map(link => {
        const isActive = location.pathname === link.to;
        const Icon = link.icon;
        return (
          <Link 
            key={link.to}
            to={link.to}
            className={`flex items-center gap-1.5 transition-colors ${
              isActive 
                ? 'text-white' 
                : 'hover:text-white'
            }`}
          >
            {Icon && <Icon size={14} className={isActive ? 'text-purple-400' : ''} />}
            {link.label}
          </Link>
        );
      })}
    </div>
  );
};

const Navbar: React.FC = () => {
  const {
    isConnected,
    isConnecting,
    error,
    displayAddress,
    address,
    tokenAddress,
    pairingUri,
    connect,
    disconnect,
    refreshMusdBalance,
  } = useWallet();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isFaucetModalOpen, setIsFaucetModalOpen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleConnectClick = () => {
    setIsModalOpen(true);
  };

  const handleConnect = async () => {
    await connect();
  };

  // Close modal when successfully connected
  React.useEffect(() => {
    if (isConnected && isModalOpen) {
      setIsModalOpen(false);
    }
  }, [isConnected, isModalOpen]);

  const handleCopyAddress = async () => {
    if (address) {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDisconnect = async () => {
    await disconnect();
    setIsDropdownOpen(false);
  };

  const handleClaimMusd = async () => {
    if (!tokenAddress) {
      return { success: false, message: 'No wallet connected' };
    }
    try {
      const result = await claimMusd(tokenAddress);
      if (result.success) {
        // Refresh MUSD balance after successful claim
        refreshMusdBalance?.();
      }
      return result;
    } catch (err: any) {
      console.error('Claim failed:', err);
      return { success: false, message: err.message || 'Failed to claim' };
    }
  };

  return (
    <>
      <nav className="sticky top-0 z-50 bg-market-dark/80 backdrop-blur-md border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          
          {/* Logo & Links */}
          <div className="flex items-center gap-8">
            <Link to="/" className="flex items-center gap-2 cursor-pointer">
              <div className="bg-bch-green p-1.5 rounded-lg">
                <Zap size={20} className="text-white fill-current" />
              </div>
              <span className="text-xl font-bold tracking-tight text-white">BCH<span className="text-bch-green">Predict</span></span>
            </Link>

            <NavLinks />
          </div>

          {/* Portfolio & Wallet */}
          <div className="flex items-center gap-4">
            {/* Portfolio Dropdown (only shows when connected) */}
            <PortfolioDropdown />

            {/* Faucet Button (only shows when connected) */}
            {isConnected && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setIsFaucetModalOpen(true)}
                className="gap-1.5"
                title="Get MUSD for trading"
              >
                <Coins size={14} />
                Get MUSD
              </Button>
            )}

            {isConnected && displayAddress ? (
              <div className="relative">
                <button 
                  onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                  className="flex items-center gap-2 bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-lg px-3 py-1.5 transition-colors"
                >
                  <div className="w-2 h-2 rounded-full bg-bch-green animate-pulse"></div>
                  <span className="text-sm font-medium text-slate-200">{displayAddress}</span>
                  <ChevronDown size={14} className={`text-slate-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Dropdown Menu */}
                {isDropdownOpen && (
                  <>
                    {/* Backdrop to close dropdown */}
                    <div 
                      className="fixed inset-0 z-40" 
                      onClick={() => setIsDropdownOpen(false)}
                    />
                    
                    <div className="absolute right-0 top-full mt-2 w-64 bg-slate-800 border border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
                      {/* Full Address */}
                      <div className="p-3 border-b border-slate-700">
                        <p className="text-xs text-slate-500 mb-1">Connected Address</p>
                        <div className="flex items-center gap-2">
                          <code className="text-xs text-slate-300 font-mono break-all flex-1">
                            {address}
                          </code>
                          <button
                            onClick={handleCopyAddress}
                            className="text-slate-400 hover:text-white transition-colors p-1"
                          >
                            {copied ? <Check size={14} className="text-bch-green" /> : <Copy size={14} />}
                          </button>
                        </div>
                      </div>

                      {/* Network Indicator */}
                      <div className="px-3 py-2 border-b border-slate-700 flex items-center justify-between">
                        <span className="text-xs text-slate-500">Network</span>
                        <span className="text-xs text-amber-400 font-medium">Chipnet (Testnet)</span>
                      </div>

                      {/* Disconnect */}
                      <button
                        onClick={handleDisconnect}
                        className="w-full px-3 py-3 flex items-center gap-2 text-rose-400 hover:bg-slate-700/50 transition-colors"
                      >
                        <LogOut size={16} />
                        <span className="text-sm font-medium">Disconnect</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <Button 
                variant="primary" 
                size="sm" 
                onClick={handleConnectClick} 
                className="gap-2"
                disabled={isConnecting}
              >
                <Wallet size={16} /> 
                {isConnecting ? 'Connecting...' : 'Connect'}
              </Button>
            )}

            <button className="md:hidden text-slate-400 hover:text-white">
              <Menu size={24} />
            </button>
          </div>

        </div>
      </nav>

      {/* Connect Modal */}
      <ConnectModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        isConnecting={isConnecting}
        error={error}
        onConnect={handleConnect}
        pairingUri={pairingUri}
      />

      {/* Faucet Modal */}
      <FaucetModal
        isOpen={isFaucetModalOpen}
        onClose={() => setIsFaucetModalOpen(false)}
        onClaim={handleClaimMusd}
      />
    </>
  );
};

export default Navbar;
