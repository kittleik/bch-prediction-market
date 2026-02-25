import React, { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import Button from './Button';
import ConnectModal from './ConnectModal';
import FaucetModal from './FaucetModal';
import PortfolioDropdown from './PortfolioDropdown';
import { Menu, X, Zap, Wallet, LogOut, ChevronDown, Copy, Check, Beaker, Coins, Briefcase } from 'lucide-react';
import { useWallet } from '../src/wallet';
import { claimMusd } from '../src/services/coordinatorApi';

const NavLinks: React.FC = () => {
  const location = useLocation();
  const { isConnected } = useWallet();

  const links = [
    { to: '/', label: 'Markets', icon: Zap },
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
  const location = useLocation();
  const {
    isConnected,
    isConnecting,
    error,
    displayAddress,
    address,
    tokenAddress,
    pairingUri,
    connect,
    connectRiften,
    disconnect,
    cancelConnect,
    refreshMusdBalance,
    connectionMethod,
    riftenStatus,
    walletName,
  } = useWallet();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isFaucetModalOpen, setIsFaucetModalOpen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, right: 0 });
  const walletButtonRef = useRef<HTMLButtonElement>(null);

  const handleWalletDropdownToggle = () => {
    if (!isDropdownOpen && walletButtonRef.current) {
      const rect = walletButtonRef.current.getBoundingClientRect();
      setDropdownPosition({
        top: rect.bottom + 8,
        right: window.innerWidth - rect.right,
      });
    }
    setIsDropdownOpen(!isDropdownOpen);
  };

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

  // Close mobile menu on navigation
  React.useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  // Close mobile menu when wallet connects (only when isConnected changes from false to true)
  const prevIsConnected = React.useRef(isConnected);
  React.useEffect(() => {
    if (isConnected && !prevIsConnected.current && isMobileMenuOpen) {
      setIsMobileMenuOpen(false);
    }
    prevIsConnected.current = isConnected;
  }, [isConnected, isMobileMenuOpen]);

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
            {/* Portfolio Dropdown (only shows when connected, desktop only) */}
            <div className="hidden md:block">
              <PortfolioDropdown />
            </div>

            {/* Faucet Button (only shows when connected, desktop only) */}
            {isConnected && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setIsFaucetModalOpen(true)}
                className="gap-1.5 hidden md:flex"
                title="Get MUSD for trading"
              >
                <Coins size={14} />
                Get MUSD
              </Button>
            )}

            {isConnected && displayAddress ? (
              <div className="relative hidden md:block">
                <button
                  ref={walletButtonRef}
                  onClick={handleWalletDropdownToggle}
                  className="flex items-center gap-2 bg-slate-800 border border-slate-700 hover:border-slate-600 rounded-lg px-3 py-1.5 transition-colors"
                >
                  <div className="w-2 h-2 rounded-full bg-bch-green animate-pulse"></div>
                  <span className="text-sm font-medium text-slate-200">{displayAddress}</span>
                  <ChevronDown size={14} className={`text-slate-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {/* Dropdown Menu - rendered via portal to escape nav's stacking context */}
                {isDropdownOpen && createPortal(
                  <>
                    {/* Backdrop to close dropdown */}
                    <div
                      className="fixed inset-0 z-[99]"
                      onClick={() => setIsDropdownOpen(false)}
                    />

                    <div
                      className="fixed w-64 bg-slate-800 border border-slate-700 rounded-xl shadow-xl z-[100] overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200"
                      style={{ top: dropdownPosition.top, right: dropdownPosition.right }}
                    >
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
                  </>,
                  document.body
                )}
              </div>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={handleConnectClick}
                className="gap-2 hidden md:flex"
                disabled={isConnecting}
              >
                <Wallet size={16} />
                {isConnecting ? 'Connecting...' : 'Connect'}
              </Button>
            )}

            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="md:hidden text-slate-400 hover:text-white"
            >
              <Menu size={24} />
            </button>
          </div>

        </div>
      </nav>

      {/* Connect Modal */}
      <ConnectModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          if (isConnecting) {
            cancelConnect();
          }
        }}
        isConnecting={isConnecting}
        error={error}
        onConnect={handleConnect}
        onConnectRiften={connectRiften}
        pairingUri={pairingUri}
        connectionMethod={connectionMethod}
        riftenStatus={riftenStatus}
      />

      {/* Faucet Modal */}
      <FaucetModal
        isOpen={isFaucetModalOpen}
        onClose={() => setIsFaucetModalOpen(false)}
        onClaim={handleClaimMusd}
      />

      {/* Mobile Menu */}
      {isMobileMenuOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-40 md:hidden animate-in fade-in duration-200"
            onClick={() => setIsMobileMenuOpen(false)}
          />

          {/* Slide-out Panel */}
          <div className="fixed top-0 right-0 h-full w-80 max-w-[85vw] bg-market-dark border-l border-slate-700 z-50 md:hidden animate-in slide-in-from-right duration-200 flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-slate-700">
              <Link
                to="/"
                className="flex items-center gap-2"
                onClick={() => setIsMobileMenuOpen(false)}
              >
                <div className="bg-bch-green p-1.5 rounded-lg">
                  <Zap size={18} className="text-white fill-current" />
                </div>
                <span className="text-lg font-bold text-white">
                  BCH<span className="text-bch-green">Predict</span>
                </span>
              </Link>
              <button
                onClick={() => setIsMobileMenuOpen(false)}
                className="p-2 text-slate-400 hover:text-white transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            {/* Navigation Links */}
            <div className="flex-1 overflow-y-auto p-4">
              <nav className="space-y-1">
                <Link
                  to="/"
                  className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                    location.pathname === '/'
                      ? 'bg-slate-700/50 text-white'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Zap size={18} />
                  Markets
                </Link>
                <Link
                  to="/playground"
                  className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                    location.pathname === '/playground'
                      ? 'bg-slate-700/50 text-white'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Beaker size={18} />
                  Playground
                </Link>
                {isConnected && (
                  <Link
                    to="/portfolio"
                    className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                      location.pathname === '/portfolio'
                        ? 'bg-slate-700/50 text-white'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Briefcase size={18} />
                    Portfolio
                  </Link>
                )}
              </nav>

              {/* Divider */}
              <div className="border-t border-slate-700 my-4" />

              {/* Wallet Section */}
              {isConnected ? (
                <div className="space-y-3">
                  {/* Address Display */}
                  <div className="bg-slate-800/50 rounded-lg p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-2 h-2 rounded-full bg-bch-green animate-pulse" />
                      <span className="text-xs text-slate-500">Connected</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="text-xs text-slate-300 font-mono break-all flex-1">
                        {address}
                      </code>
                      <button
                        onClick={handleCopyAddress}
                        className="text-slate-400 hover:text-white transition-colors p-1"
                      >
                        {copied ? (
                          <Check size={14} className="text-bch-green" />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-700">
                      <span className="text-xs text-slate-500">Network</span>
                      <span className="text-xs text-amber-400 font-medium">
                        Chipnet (Testnet)
                      </span>
                    </div>
                  </div>

                  {/* Get MUSD Button */}
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setIsFaucetModalOpen(true);
                    }}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-bch-green/20 text-bch-green rounded-lg font-medium hover:bg-bch-green/30 transition-colors"
                  >
                    <Coins size={18} />
                    Get MUSD
                  </button>

                  {/* Disconnect Button */}
                  <button
                    onClick={handleDisconnect}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                  >
                    <LogOut size={18} />
                    Disconnect
                  </button>
                </div>
              ) : (
                <Button
                  variant="primary"
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    handleConnectClick();
                  }}
                  className="w-full justify-center gap-2"
                  disabled={isConnecting}
                >
                  <Wallet size={18} />
                  {isConnecting ? 'Connecting...' : 'Connect Wallet'}
                </Button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
};

export default Navbar;
