
import React, { useState } from 'react';
import { Holder, Trade, OutcomeType, Market } from '../types';
import { MOCK_HOLDERS, MOCK_TRADES } from '../constants';
import { Users, Activity, BarChart3 } from 'lucide-react';

interface MarketTabsProps {
  market: Market;
  relatedMarkets: Market[];
}

const MarketTabs: React.FC<MarketTabsProps> = ({ market, relatedMarkets }) => {
  const [activeTab, setActiveTab] = useState<'volume' | 'holders' | 'activity'>('activity');
  const [filterOutcomeId, setFilterOutcomeId] = useState<string>('all');

  // Combine markets to get all possible outcomes in the group
  const allMarkets = [market, ...relatedMarkets].sort((a, b) => {
    if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
      return a.sortOrder - b.sortOrder;
    }
    return b.probYes - a.probYes;
  });

  // Get list of valid IDs for this group to filter out irrelevant global mock data
  const groupMarketIds = allMarkets.map(m => m.id);
  
  // Check if this is a single market (no need for filter in that case)
  const isSingleMarket = allMarkets.length === 1;

  // Filter Logic: 
  // 1. Must belong to the current market group (prevent "Unknown" labels from other markets)
  // 2. Must match the specific filter if selected
  const filteredHolders = MOCK_HOLDERS.filter(h => {
    const belongsToGroup = groupMarketIds.includes(h.marketId);
    if (!belongsToGroup) return false;
    return filterOutcomeId === 'all' || h.marketId === filterOutcomeId;
  });

  const filteredTrades = MOCK_TRADES.filter(t => {
    const belongsToGroup = groupMarketIds.includes(t.marketId);
    if (!belongsToGroup) return false;
    return filterOutcomeId === 'all' || t.marketId === filterOutcomeId;
  });

  // Helper to get outcome label from ID
  const getOutcomeLabel = (marketId: string) => {
    const m = allMarkets.find(am => am.id === marketId);
    return m ? (m.outcomeLabel || m.question) : 'Unknown';
  };

  const FilterBar = () => (
    <div className="flex items-center gap-2 p-4 bg-slate-800/20 border-b border-slate-700/50 overflow-x-auto">
      <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider mr-2">Filter:</span>
      <button
        onClick={() => setFilterOutcomeId('all')}
        className={`px-3 py-1 text-xs font-medium rounded-full transition-colors ${
          filterOutcomeId === 'all' 
            ? 'bg-slate-700 text-white' 
            : 'bg-slate-800 text-slate-400 hover:text-white'
        }`}
      >
        All
      </button>
      {allMarkets.map(m => (
        <button
          key={m.id}
          onClick={() => setFilterOutcomeId(m.id)}
          className={`px-3 py-1 text-xs font-medium rounded-full transition-colors whitespace-nowrap ${
            filterOutcomeId === m.id
              ? 'bg-slate-700 text-white' 
              : 'bg-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          {m.outcomeLabel || m.question}
        </button>
      ))}
    </div>
  );

  return (
    <div className="bg-market-card border border-slate-700 rounded-xl overflow-hidden mt-6">
      {/* Tabs Header */}
      <div className="flex border-b border-slate-700">
        <button
          onClick={() => setActiveTab('activity')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'activity'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <Activity size={16} /> Activity
        </button>
        <button
          onClick={() => setActiveTab('holders')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'holders'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <Users size={16} /> Top Holders
        </button>
        <button
          onClick={() => setActiveTab('volume')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'volume'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <BarChart3 size={16} /> Volume
        </button>
        {/* Comments tab - commented out for now
        <button
          onClick={() => setActiveTab('comments')}
          className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors border-b-2 ${
            activeTab === 'comments'
              ? 'border-bch-green text-white bg-slate-800/50'
              : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-800/30'
          }`}
        >
          <MessageSquare size={16} /> Comments
        </button>
        */}
      </div>

      {/* Tab Content */}
      <div className="p-0">
        
        {/* VOLUME */}
        {activeTab === 'volume' && (
          <div className="p-6">
            {/* Total Volume */}
            <div className="mb-6">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">
                Total Volume
              </div>
              <div className="text-3xl font-bold text-white">
                {allMarkets.reduce((sum, m) => sum + m.volume, 0).toLocaleString()} <span className="text-lg text-slate-400">MUSD</span>
              </div>
            </div>

            {/* Volume by Outcome */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* YES Volume */}
              <div className="bg-emerald-900/10 border border-emerald-800/30 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-3 h-3 rounded-full bg-market-yes"></div>
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">YES Volume</span>
                </div>
                <div className="text-2xl font-bold text-market-yes mb-2">
                  {Math.round(allMarkets.reduce((sum, m) => sum + m.volume * m.probYes, 0)).toLocaleString()} <span className="text-sm text-slate-400">MUSD</span>
                </div>
                <div className="text-xs text-slate-500">
                  {((allMarkets.reduce((sum, m) => sum + m.volume * m.probYes, 0) / allMarkets.reduce((sum, m) => sum + m.volume, 0)) * 100).toFixed(1)}% of total volume
                </div>
              </div>

              {/* NO Volume */}
              <div className="bg-rose-900/10 border border-rose-800/30 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-3 h-3 rounded-full bg-market-no"></div>
                  <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">NO Volume</span>
                </div>
                <div className="text-2xl font-bold text-market-no mb-2">
                  {Math.round(allMarkets.reduce((sum, m) => sum + m.volume * m.probNo, 0)).toLocaleString()} <span className="text-sm text-slate-400">MUSD</span>
                </div>
                <div className="text-xs text-slate-500">
                  {((allMarkets.reduce((sum, m) => sum + m.volume * m.probNo, 0) / allMarkets.reduce((sum, m) => sum + m.volume, 0)) * 100).toFixed(1)}% of total volume
                </div>
              </div>
            </div>

            {/* Volume by Market (for multi-outcome markets) */}
            {!isSingleMarket && (
              <div className="mt-6">
                <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">
                  Volume by Outcome
                </div>
                <div className="space-y-4">
                  {allMarkets.map((m) => {
                    const totalVol = allMarkets.reduce((sum, mk) => sum + mk.volume, 0);
                    const pct = (m.volume / totalVol) * 100;
                    const yesVol = Math.round(m.volume * m.probYes);
                    const noVol = Math.round(m.volume * m.probNo);
                    return (
                      <div key={m.id} className="bg-slate-800/30 rounded-lg p-4">
                        {/* Header with outcome name and total */}
                        <div className="flex justify-between items-center mb-3">
                          <div className="flex items-center gap-2">
                            <div 
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: m.color || '#10B981' }}
                            ></div>
                            <span className="text-sm font-semibold text-slate-200">
                              {m.outcomeLabel || m.question}
                            </span>
                          </div>
                          <span className="text-sm font-mono text-white">
                            {m.volume.toLocaleString()} MUSD
                          </span>
                        </div>
                        
                        {/* YES/NO Volume breakdown */}
                        <div className="grid grid-cols-2 gap-3 mb-3">
                          <div className="bg-emerald-900/20 rounded-lg px-3 py-2">
                            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">YES</div>
                            <div className="text-sm font-bold text-market-yes">{yesVol.toLocaleString()}</div>
                            <div className="text-[10px] text-slate-500">{(m.probYes * 100).toFixed(0)}%</div>
                          </div>
                          <div className="bg-rose-900/20 rounded-lg px-3 py-2">
                            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-1">NO</div>
                            <div className="text-sm font-bold text-market-no">{noVol.toLocaleString()}</div>
                            <div className="text-[10px] text-slate-500">{(m.probNo * 100).toFixed(0)}%</div>
                          </div>
                        </div>

                        {/* Progress bar */}
                        <div className="w-full bg-slate-700 rounded-full h-1.5">
                          <div 
                            className="h-1.5 rounded-full transition-all"
                            style={{ 
                              width: `${pct}%`,
                              backgroundColor: m.color || '#10B981'
                            }}
                          ></div>
                        </div>
                        <div className="text-[10px] text-slate-500 mt-1">
                          {pct.toFixed(1)}% of total volume
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TOP HOLDERS */}
        {activeTab === 'holders' && (
          <div>
            {!isSingleMarket && <FilterBar />}
            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-700">
              {/* YES Holders */}
              <div>
                <div className="px-4 py-3 border-b border-slate-700 bg-emerald-900/10 text-xs font-bold text-market-yes uppercase tracking-wider">
                  Yes Holders
                </div>
                <div className="divide-y divide-slate-700/50">
                  {filteredHolders.filter(h => h.side === OutcomeType.YES).map((holder, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                      <div className="flex items-center gap-3">
                        <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-emerald-400 to-teal-500"></div>
                        <div className="flex flex-col">
                          <span className="text-sm text-slate-200 font-medium">{holder.user}</span>
                          {!isSingleMarket && (
                            <span className="text-[10px] font-medium text-slate-400 bg-slate-800 border border-slate-700 px-1.5 py-0.5 rounded w-fit mt-1">
                              {getOutcomeLabel(holder.marketId)}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-sm text-market-yes font-mono">{holder.shares.toLocaleString()}</span>
                    </div>
                  ))}
                  {filteredHolders.filter(h => h.side === OutcomeType.YES).length === 0 && (
                     <div className="p-4 text-center text-xs text-slate-500">No holders found.</div>
                  )}
                </div>
              </div>

              {/* NO Holders */}
              <div>
                <div className="px-4 py-3 border-b border-slate-700 bg-rose-900/10 text-xs font-bold text-market-no uppercase tracking-wider">
                  No Holders
                </div>
                <div className="divide-y divide-slate-700/50">
                  {filteredHolders.filter(h => h.side === OutcomeType.NO).map((holder, idx) => (
                    <div key={idx} className="flex items-center justify-between p-3 hover:bg-slate-800/30">
                      <div className="flex items-center gap-3">
                        <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-orange-400 to-rose-500"></div>
                        <div className="flex flex-col">
                          <span className="text-sm text-slate-200 font-medium">{holder.user}</span>
                          {!isSingleMarket && (
                            <span className="text-[10px] font-medium text-slate-400 bg-slate-800 border border-slate-700 px-1.5 py-0.5 rounded w-fit mt-1">
                              {getOutcomeLabel(holder.marketId)}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="text-sm text-market-no font-mono">{holder.shares.toLocaleString()}</span>
                    </div>
                  ))}
                  {filteredHolders.filter(h => h.side === OutcomeType.NO).length === 0 && (
                     <div className="p-4 text-center text-xs text-slate-500">No holders found.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ACTIVITY / RECENT TRADES */}
        {activeTab === 'activity' && (
          <div>
            {!isSingleMarket && <FilterBar />}
            <div className="divide-y divide-slate-700/50">
               {/* Grid columns: 7 for multi-market, 6 for single-market (no Bet column) */}
               <div className={`grid px-4 py-2 text-xs text-slate-500 uppercase font-semibold bg-slate-800/30 ${isSingleMarket ? 'grid-cols-6' : 'grid-cols-7'}`}>
                 <span className="col-span-1">User</span>
                 {!isSingleMarket && <span className="col-span-1">Bet</span>}
                 <span className="col-span-1">Side</span>
                 <span className="col-span-1 text-right">Shares</span>
                 <span className="col-span-1 text-right">Price</span>
                 <span className="col-span-1 text-right">Total</span>
                 <span className="col-span-1 text-right">Time</span>
               </div>
               
               {filteredTrades.map((trade) => (
                 <div key={trade.id} className={`grid px-4 py-3 items-center hover:bg-slate-800/30 ${isSingleMarket ? 'grid-cols-6' : 'grid-cols-7'}`}>
                   {/* User */}
                   <div className="flex items-center gap-2 col-span-1">
                     <div className="w-6 h-6 rounded-full bg-slate-700"></div>
                     <span className="text-sm text-slate-200 truncate">{trade.user}</span>
                   </div>
                   
                   {/* Bet (Market Label) - Only show for multi-market */}
                   {!isSingleMarket && (
                     <div className="col-span-1">
                        <span className="text-sm text-slate-300 font-medium">
                          {getOutcomeLabel(trade.marketId)}
                        </span>
                     </div>
                   )}
                   
                   {/* Side */}
                   <div className="col-span-1">
                     <span className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded font-bold shadow-sm ${
                       trade.outcome === OutcomeType.YES 
                         ? 'bg-market-yes text-white' 
                         : 'bg-market-no text-white'
                     }`}>
                       {trade.type} {trade.outcome}
                     </span>
                   </div>

                   {/* Amount (Shares) */}
                   <div className="col-span-1 text-right font-mono text-sm text-slate-300">
                     {trade.amount.toLocaleString()}
                   </div>

                   {/* Price */}
                   <div className="col-span-1 text-right font-mono text-sm text-slate-200">
                      ${trade.price.toFixed(2)}
                   </div>

                   {/* Total Value */}
                   <div className="col-span-1 text-right font-mono text-sm text-white">
                      ${(trade.amount * trade.price).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                   </div>

                   {/* Time */}
                   <div className="col-span-1 text-right text-xs text-slate-500">
                      {trade.timeAgo}
                   </div>
                 </div>
               ))}
               
               {filteredTrades.length === 0 && (
                 <div className="p-8 text-center text-slate-500">
                   No activity found for this filter.
                 </div>
               )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default MarketTabs;
