import React, { useState } from 'react';
import PlaygroundMarketCard from '../components/PlaygroundMarketCard';
import PlaygroundGroupedMarketCard from '../components/PlaygroundGroupedMarketCard';
import CategoryModal from '../components/CategoryModal';
import { ArrowDownAZ, Check, ChevronDown, ChevronRight, Filter, HelpCircle, Newspaper, Wifi, X } from 'lucide-react';
import { useMarkets } from '../src/hooks/useMarkets';
import type { StoredMarket } from '../src/services/coordinatorApi';
import { MARKET_CATEGORIES, SPORTS_COMPETITIONS, getCompetitionName } from '../src/constants/categories';

export default function Home() {
  const [activeFilters, setActiveFilters] = useState<Set<string>>(new Set());
  const [showFilterDropdown, setShowFilterDropdown] = useState(false);
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<'active' | 'resolved'>('active');
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [sortOption, setSortOption] = useState<string>('newest');
  const [showSortDropdown, setShowSortDropdown] = useState(false);

  const { storedMarkets, marketPrices, marketVolumes, isLoading, error, refresh } = useMarkets(true);

  const visibleMarkets = storedMarkets.filter(m => m.status === statusFilter);

  const filteredMarkets = activeFilters.size === 0
    ? visibleMarkets
    : visibleMarkets.filter(m => {
        for (const f of activeFilters) {
          if (f === 'Other' && m.category !== 'Sports') return true;
          if (m.category === f) return true;
          if (m.subcategory === f) return true;
          if (m.competition === f) return true;
        }
        return false;
      });

  const groupedMarkets = filteredMarkets.reduce((acc, market) => {
    const key = market.groupId || market.id;
    if (!acc[key]) acc[key] = [];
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
      default:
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

  const toggleFilter = (key: string) => {
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const removeFilter = (key: string) => {
    setActiveFilters(prev => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const clearAllFilters = () => setActiveFilters(new Set());

  const toggleExpanded = (key: string) => {
    setExpandedNodes(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const getFilterLabel = (key: string): string => {
    const compName = getCompetitionName(key);
    if (compName) return compName;
    return key;
  };

  const sportsSubcategories = MARKET_CATEGORIES.Sports.filter(s => s !== 'Other');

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
        <div className="flex items-center gap-2 flex-wrap">
          {/* Filter Dropdown Trigger */}
          <div className="relative">
            <button
              onClick={() => setShowFilterDropdown(prev => !prev)}
              className={`relative flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all border ${
                activeFilters.size > 0
                  ? 'bg-blue-500/10 border-blue-500/30 text-blue-400'
                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
              }`}
            >
              <Filter size={14} />
              Filter
              {activeFilters.size > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] flex items-center justify-center text-[10px] font-semibold rounded-full bg-blue-500 text-white">
                  {activeFilters.size}
                </span>
              )}
            </button>

            {showFilterDropdown && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowFilterDropdown(false)} />
                <div className="absolute left-0 top-full mt-2 z-50 w-72 bg-slate-800 border border-slate-700 rounded-lg shadow-xl py-1 max-h-[60vh] overflow-y-auto">
                  {/* Sports */}
                  <div>
                    <button
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-slate-700 transition-colors"
                      onClick={() => toggleExpanded('Sports')}
                    >
                      {expandedNodes.has('Sports') ? <ChevronDown size={14} className="text-slate-500" /> : <ChevronRight size={14} className="text-slate-500" />}
                      <span
                        className={`flex-1 text-left font-medium ${activeFilters.has('Sports') ? 'text-blue-400' : 'text-slate-200'}`}
                        onClick={(e) => { e.stopPropagation(); toggleFilter('Sports'); }}
                      >
                        Sports
                      </span>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center cursor-pointer ${
                          activeFilters.has('Sports') ? 'bg-blue-500 border-blue-500' : 'border-slate-600'
                        }`}
                        onClick={(e) => { e.stopPropagation(); toggleFilter('Sports'); }}
                      >
                        {activeFilters.has('Sports') && <Check size={10} className="text-white" />}
                      </span>
                    </button>

                    {expandedNodes.has('Sports') && (
                      <div>
                        {sportsSubcategories.map(sub => {
                          const competitions = SPORTS_COMPETITIONS[sub] || [];
                          const hasChildren = competitions.length > 0;
                          const subKey = `Sports:${sub}`;
                          return (
                            <div key={sub}>
                              <button
                                className="w-full flex items-center gap-2 pl-7 pr-3 py-1.5 text-xs hover:bg-slate-700 transition-colors"
                                onClick={() => hasChildren ? toggleExpanded(subKey) : toggleFilter(sub)}
                              >
                                {hasChildren ? (
                                  expandedNodes.has(subKey) ? <ChevronDown size={12} className="text-slate-500" /> : <ChevronRight size={12} className="text-slate-500" />
                                ) : (
                                  <span className="w-3" />
                                )}
                                <span
                                  className={`flex-1 text-left ${activeFilters.has(sub) ? 'text-blue-400' : 'text-slate-300'}`}
                                  onClick={(e) => { e.stopPropagation(); toggleFilter(sub); }}
                                >
                                  {sub}
                                </span>
                                <span
                                  className={`w-4 h-4 rounded border flex items-center justify-center cursor-pointer ${
                                    activeFilters.has(sub) ? 'bg-blue-500 border-blue-500' : 'border-slate-600'
                                  }`}
                                  onClick={(e) => { e.stopPropagation(); toggleFilter(sub); }}
                                >
                                  {activeFilters.has(sub) && <Check size={10} className="text-white" />}
                                </span>
                              </button>

                              {hasChildren && expandedNodes.has(subKey) && (
                                <div>
                                  {competitions.map(comp => (
                                    <button
                                      key={comp.key}
                                      className="w-full flex items-center gap-2 pl-14 pr-3 py-1.5 text-xs hover:bg-slate-700 transition-colors"
                                      onClick={() => toggleFilter(comp.key)}
                                    >
                                      <span className={`flex-1 text-left ${activeFilters.has(comp.key) ? 'text-blue-400' : 'text-slate-400'}`}>
                                        {comp.name}
                                      </span>
                                      <span
                                        className={`w-4 h-4 rounded border flex items-center justify-center ${
                                          activeFilters.has(comp.key) ? 'bg-blue-500 border-blue-500' : 'border-slate-600'
                                        }`}
                                      >
                                        {activeFilters.has(comp.key) && <Check size={10} className="text-white" />}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-700 my-1" />

                  {/* Other */}
                  <button
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-slate-700 transition-colors"
                    onClick={() => toggleFilter('Other')}
                  >
                    <span className="w-3.5" />
                    <span className={`flex-1 text-left font-medium ${activeFilters.has('Other') ? 'text-blue-400' : 'text-slate-200'}`}>
                      Other
                    </span>
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center ${
                        activeFilters.has('Other') ? 'bg-blue-500 border-blue-500' : 'border-slate-600'
                      }`}
                    >
                      {activeFilters.has('Other') && <Check size={10} className="text-white" />}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Active Filter Chips */}
          {Array.from(activeFilters).map(f => (
            <span
              key={f}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-blue-500/10 border border-blue-500/30 text-blue-400"
            >
              {getFilterLabel(f)}
              <button onClick={() => removeFilter(f)} className="hover:text-white transition-colors">
                <X size={12} />
              </button>
            </span>
          ))}

          {activeFilters.size > 1 && (
            <button
              onClick={clearAllFilters}
              className="text-xs text-slate-500 hover:text-slate-300 transition-colors"
            >
              Clear all
            </button>
          )}

          <button
            onClick={() => setIsCategoryModalOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap bg-slate-800/50 border border-slate-700 text-slate-400 hover:text-bch-green hover:border-bch-green/50 transition-all"
          >
            <HelpCircle size={12} />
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

      {/* Error Banner */}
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
