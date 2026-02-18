import React, { useState } from 'react';
import PlaygroundMarketCard from '../components/PlaygroundMarketCard';
import PlaygroundGroupedMarketCard from '../components/PlaygroundGroupedMarketCard';
import CategoryModal from '../components/CategoryModal';
import { Filter, Trophy, TrendingUp, Newspaper, HelpCircle, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { useMarkets } from '../src/hooks/useMarkets';
import type { StoredMarket } from '../src/services/coordinatorApi';

export default function Home() {
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [useLiveData, setUseLiveData] = useState(true);

  // Fetch live markets from coordinator
  const { storedMarkets, marketPrices, marketVolumes, isLoading, error, refresh } = useMarkets(useLiveData);

  const isUsingLive = useLiveData && storedMarkets.length > 0;

  // Filter to only show active/resolved markets (not pending)
  const visibleMarkets = storedMarkets.filter(m => m.status !== 'pending');

  // Sports focused categories
  const categories = ['All', 'NFL', 'NBA', 'Soccer', 'UFC', 'Tennis'];

  const filteredMarkets = categoryFilter === 'All'
    ? visibleMarkets
    : visibleMarkets.filter(m => m.category === categoryFilter || m.subcategory === categoryFilter);

  // Group markets by groupId (linked markets share the same groupId)
  const groupedMarkets = filteredMarkets.reduce((acc, market) => {
    const key = market.groupId || market.id;
    if (!acc[key]) {
      acc[key] = [];
    }
    acc[key].push(market);
    return acc;
  }, {} as Record<string, StoredMarket[]>);

  const groupEntries = Object.entries(groupedMarkets);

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
          {/* Live/Mock Toggle */}
          <button
            onClick={() => setUseLiveData(!useLiveData)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full border transition-all ${
              isUsingLive
                ? 'bg-green-500/10 border-green-500/30 text-green-400'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
            }`}
            title={isUsingLive ? 'Using live data from coordinator' : 'Using mock data'}
          >
            {isUsingLive ? <Wifi size={14} /> : <WifiOff size={14} />}
            {isUsingLive ? 'Live' : 'Mock'}
          </button>

          {/* Refresh button (when using live) */}
          {useLiveData && (
            <button
              onClick={refresh}
              disabled={isLoading}
              className="flex items-center gap-1 hover:text-white transition-colors disabled:opacity-50"
            >
              <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
            </button>
          )}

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

      {/* Error Banner (when live data fails) */}
      {useLiveData && error && (
        <div className="mb-6 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-400 text-sm flex items-center justify-between">
          <span>Could not connect to coordinator.</span>
          <button onClick={refresh} className="underline hover:text-amber-300">
            Retry
          </button>
        </div>
      )}

      {/* Market Grid */}
      {groupEntries.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {groupEntries.map(([groupKey, groupMarkets]) => {
            if (groupMarkets.length === 1) {
              const market = groupMarkets[0];
              const priceData = marketPrices.get(market.id);
              const volumeData = marketVolumes.get(market.id);
              return (
                <PlaygroundMarketCard
                  key={market.id}
                  market={market}
                  yesPrice={priceData?.yesPrice ?? null}
                  noPrice={priceData?.noPrice ?? null}
                  volume={volumeData?.totalVolume ?? 0}
                  showExplorerLink={false}
                />
              );
            } else {
              return (
                <PlaygroundGroupedMarketCard
                  key={groupKey}
                  markets={groupMarkets}
                  priceData={marketPrices}
                  volumeData={marketVolumes}
                  showExplorerLink={false}
                />
              );
            }
          })}
        </div>
      ) : (
        <div className="text-center py-20 text-slate-500">
          <Newspaper size={48} className="mx-auto mb-4 opacity-50" />
          <p>{isLoading ? 'Loading markets...' : 'No markets found.'}</p>
        </div>
      )}
    </div>
  );
}
