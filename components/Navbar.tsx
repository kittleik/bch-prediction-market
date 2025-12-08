
import React, { useState } from 'react';
import Button from './Button';
import { Search, Menu, Zap, Wallet } from 'lucide-react';

const Navbar: React.FC = () => {
  const [walletAddress, setWalletAddress] = useState<string | null>(null);

  const handleConnect = () => {
    // Mock wallet connection
    setTimeout(() => {
      setWalletAddress("bitcoincash:qpm2qsznhks23...");
    }, 500);
  };

  return (
    <nav className="sticky top-0 z-50 bg-market-dark/80 backdrop-blur-md border-b border-slate-800">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
        
        {/* Logo & Links */}
        <div className="flex items-center gap-8">
          <div className="flex items-center gap-2 cursor-pointer">
            <div className="bg-bch-green p-1.5 rounded-lg">
              <Zap size={20} className="text-white fill-current" />
            </div>
            <span className="text-xl font-bold tracking-tight text-white">BCH<span className="text-bch-green">Predict</span></span>
          </div>

          <div className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            <a href="#" className="text-white hover:text-bch-green transition-colors">Markets</a>
            <a href="#" className="hover:text-white transition-colors">Portfolio</a>
          </div>
        </div>

        {/* Search & Wallet */}
        <div className="flex items-center gap-4">
          <div className="hidden md:flex relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
            <input 
              type="text" 
              placeholder="Search markets..." 
              className="bg-slate-800 border border-slate-700 rounded-full py-1.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500 w-64"
            />
          </div>

          {walletAddress ? (
            <div className="flex items-center gap-2 bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5">
               <div className="w-2 h-2 rounded-full bg-bch-green animate-pulse"></div>
               <span className="text-sm font-medium text-slate-200">{walletAddress.substring(0, 12)}...</span>
            </div>
          ) : (
             <Button variant="primary" size="sm" onClick={handleConnect} className="gap-2">
               <Wallet size={16} /> Connect
             </Button>
          )}

          <button className="md:hidden text-slate-400 hover:text-white">
            <Menu size={24} />
          </button>
        </div>

      </div>
    </nav>
  );
};

export default Navbar;
