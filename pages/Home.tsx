import React, { useState } from 'react';
import PlaygroundMarketCard from '../components/PlaygroundMarketCard';
import PlaygroundGroupedMarketCard from '../components/PlaygroundGroupedMarketCard';
import CategoryModal from '../components/CategoryModal';
import { ArrowDownAZ, Check, Newspaper, HelpCircle, Wifi } from 'lucide-react';
import { useMarkets } from '../src/hooks/useMarkets';
import type { StoredMarket } from '../src/services/coordinatorApi';

export default function Home() {
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'active' | 'resolved'>('active');
  const [sortOption, setSortOption] = useState<string>('newest');
  const [showSortDropdown, setShowSortDropdown] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // Fetch live markets from coordinator
  const { storedMarkets, marketPrices, marketVolumes, isLoading, error, refresh } = useMarkets(true);

  const visibleMarkets = storedMarkets.filter(m => m.status === statusFilter);

  // Sports focused categories
  const categories = ['All', 'NFL', 'NBA', 'Football', 'UFC', 'Tennis'];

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

  const sortedGroupEntries = Object.entries(groupedMarkets).sort(([, a], [, b]) => {
    const mA = a[0];
    const mB = b[0];

    const groupVolume = (markets: StoredMarket[]) =>
      markets.reduce((sum, m) => sum + (marketVolumes.get(m.id)?.totalVolume ?? 0), 0);

    switch (sortOption) {
      case 'oldest':
        return new Date(mA.createdAt).getTime() - new Date(mB.createdAt).getTime();
      case 'volume_desc':
        return groupVolume(b) - groupVolume(a);
      case 'volume_asc':
        return groupVolume(a) - groupVolume(b);
      case 'resolution_asc':
        return (mA.resolutionDate ? new Date(mA.resolutionDate).getTime() : Infinity)
             - (mB.resolutionDate ? new Date(mB.resolutionDate).getTime() : Infinity);
      case 'resolution_desc':
        return (mB.resolutionDate ? new Date(mB.resolutionDate).getTime() : -Infinity)
             - (mA.resolutionDate ? new Date(mA.resolutionDate).getTime() : -Infinity);
      default: // 'newest'
        return new Date(mB.createdAt).getTime() - new Date(mA.createdAt).getTime();
    }
  });

  const sortOptions = [
    { key: 'newest', label: 'Newest First' },
    { key: 'oldest', label: 'Oldest First' },
    { key: 'volume_desc', label: 'Volume: High to Low' },
    { key: 'volume_asc', label: 'Volume: Low to High' },
    { key: 'resolution_asc', label: 'Resolution: Soonest' },
    { key: 'resolution_desc', label: 'Resolution: Latest' },
  ];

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
          <div className="flex bg-slate-800 rounded-lg p-0.5">
            <button
              onClick={() => setStatusFilter('active')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                statusFilter === 'active'
                  ? 'bg-blue-500/20 text-blue-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Active
            </button>
            <button
              onClick={() => setStatusFilter('resolved')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                statusFilter === 'resolved'
                  ? 'bg-purple-500/20 text-purple-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Resolved
            </button>
          </div>

          <span
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border bg-amber-500/10 border-amber-500/30 text-amber-400"
            title="Connected to chipnet testnet"
          >
            <Wifi size={14} />
            Chipnet
          </span>

          <div className="relative">
            <button
              onClick={() => setShowSortDropdown(prev => !prev)}
              className={`flex items-center gap-1 hover:text-white transition-colors ${sortOption !== 'newest' ? 'text-blue-400' : ''}`}
            >
              <ArrowDownAZ size={16} />
              Sort
            </button>
            {showSortDropdown && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowSortDropdown(false)} />
                <div className="absolute right-0 top-full mt-2 z-50 w-52 bg-slate-800 border border-slate-700 rounded-lg shadow-xl py-1">
                  {sortOptions.map(opt => (
                    <button
                      key={opt.key}
                      onClick={() => { setSortOption(opt.key); setShowSortDropdown(false); }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center justify-between ${
                        sortOption === opt.key
                          ? 'text-blue-400 bg-blue-500/10'
                          : 'text-slate-300 hover:bg-slate-700 hover:text-white'
                      }`}
                    >
                      {opt.label}
                      {sortOption === opt.key && <Check size={14} />}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Error Banner (when live data fails) */}
      {error && (
        <div className="mb-6 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-400 text-sm flex items-center justify-between">
          <span>Could not connect to coordinator.</span>
          <button onClick={refresh} className="underline hover:text-amber-300">
            Retry
          </button>
        </div>
      )}

      {/* Market Grid */}
      {sortedGroupEntries.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sortedGroupEntries.map(([groupKey, groupMarkets]) => {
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
