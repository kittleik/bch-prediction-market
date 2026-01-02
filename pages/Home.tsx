import React, { useState } from 'react';
import MarketCard from '../components/MarketCard';
import MarketDetail from '../components/MarketDetail';
import CategoryModal from '../components/CategoryModal';
import { MOCK_MARKETS } from '../constants';
import { Market } from '../types';
import { Filter, Trophy, TrendingUp, Newspaper, HelpCircle } from 'lucide-react';

export default function Home() {
  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  const selectedMarket = MOCK_MARKETS.find(m => m.id === selectedMarketId);
  
  // Find related markets (siblings in the same group)
  const relatedMarkets = selectedMarket?.group 
    ? MOCK_MARKETS.filter(m => m.group === selectedMarket.group && m.id !== selectedMarket.id)
    : [];

  // Sports focused categories
  const categories = ['All', 'NFL', 'NBA', 'Soccer', 'UFC', 'Tennis'];

  const filteredMarkets = categoryFilter === 'All' 
    ? MOCK_MARKETS 
    : MOCK_MARKETS.filter(m => m.category === categoryFilter);

  // Group markets for display
  const groupedMarkets = filteredMarkets.reduce((acc, market) => {
    const key = market.group || market.id;
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push(market);
    return acc;
  }, {} as Record<string, Market[]>);

  if (selectedMarket) {
    return (
      <MarketDetail 
        market={selectedMarket} 
        relatedMarkets={relatedMarkets}
        onNavigate={(id) => setSelectedMarketId(id)}
        onBack={() => setSelectedMarketId(null)} 
      />
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 animate-in fade-in duration-500">
      <CategoryModal 
        isOpen={isCategoryModalOpen} 
        onClose={() => setIsCategoryModalOpen(false)} 
      />

      {/* Hero Section */}
      <div className="mb-10 text-center">
        <h1 className="text-4xl md:text-5xl font-bold text-white mb-4 tracking-tight">
          The Decentralized Prediction Market on <span className="text-bch-green">Bitcoin Cash</span>
        </h1>
        <p className="text-lg text-slate-400 max-w-2xl mx-auto">
          Trade on live events with low fees, instant settlement, and decentralized trust using CashTokens and MUSD.
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-2 md:pb-0">
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${
                categoryFilter === cat 
                  ? 'bg-slate-100 text-slate-900' 
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
          
          <button
            onClick={() => setIsCategoryModalOpen(true)}
            className="px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap bg-slate-800/50 border border-slate-700 text-slate-400 hover:text-bch-green hover:border-bch-green/50 transition-all flex items-center gap-1.5 ml-2"
          >
            <HelpCircle size={14} />
            Why only sports?
          </button>
        </div>

        <div className="flex items-center gap-3 text-sm text-slate-400">
          <button className="flex items-center gap-1 hover:text-white transition-colors">
            <Trophy size={16} /> Top Volume
          </button>
          <button className="flex items-center gap-1 hover:text-white transition-colors">
            <TrendingUp size={16} /> Newest
          </button>
          <button className="flex items-center gap-1 hover:text-white transition-colors">
            <Filter size={16} /> Filter
          </button>
        </div>
      </div>

      {/* Market Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {Object.values(groupedMarkets).map(group => (
          <MarketCard 
            key={group[0].group || group[0].id} 
            markets={group} 
            onClick={setSelectedMarketId} 
          />
        ))}
      </div>

      {filteredMarkets.length === 0 && (
        <div className="text-center py-20 text-slate-500">
          <Newspaper size={48} className="mx-auto mb-4 opacity-50" />
          <p>No markets found in this category.</p>
        </div>
      )}
    </div>
  );
}






















