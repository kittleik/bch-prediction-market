
import React from 'react';
import { Market } from '../types';
import { TrendingUp, Clock, Tag } from 'lucide-react';

/** Format probability: shows "X%" or "-" if no data */
const formatProb = (prob: number | null): string => {
  if (prob === null) return '-';
  return `${Math.round(prob * 100)}%`;
};

interface MarketCardProps {
  markets: Market[];
  onClick: (id: string) => void;
}

const MarketCard: React.FC<MarketCardProps> = ({ markets, onClick }) => {
  // If no markets, return null
  if (!markets.length) return null;

  const isGroup = markets.length > 1;
  const primaryMarket = markets[0];
  const totalVolume = markets.reduce((acc, m) => acc + m.volume, 0);

  // If group, use group title (legacy) or groupName (from backend linked markets), otherwise question
  const title = isGroup
    ? (primaryMarket.groupTitle || primaryMarket.groupName || primaryMarket.question)
    : primaryMarket.question;

  // Determine rendering mode: List View for Groups, Standard for Single
  // Sort logic:
  // 1. If markets have explicit sortOrder (e.g. Sports Match), use that.
  // 2. Otherwise (e.g. Super Bowl candidates), sort by probability desc to show top contenders.
  // 3. Markets with no price data (null) sort last.
  const sortedMarkets = isGroup
    ? [...markets].sort((a, b) => {
        if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
          return a.sortOrder - b.sortOrder;
        }
        // Handle null probabilities - put them at the end
        const aProb = a.probYes ?? -1;
        const bProb = b.probYes ?? -1;
        return bProb - aProb;
      })
    : markets;
  
  // Logic: If there are more than 3 options (e.g. Super Bowl), limit to 2 to save space.
  // If there are 3 or fewer (e.g. Soccer, MMA with Draw), show all of them.
  const visibleMarkets = (isGroup && sortedMarkets.length > 3) 
    ? sortedMarkets.slice(0, 2) 
    : sortedMarkets;

  return (
    <div 
      onClick={() => onClick(primaryMarket.id)}
      className="group bg-market-card border border-slate-700 rounded-xl overflow-hidden cursor-pointer hover:border-slate-500 transition-all hover:shadow-lg hover:shadow-slate-900/50 flex flex-col"
    >
      <div className="p-4 pb-2">
         {/* Icon (Optional placeholder) */}
         {/* Title */}
        <h3 className="text-base font-semibold text-slate-100 group-hover:text-bch-green transition-colors line-clamp-2 mb-2">
          {title}
        </h3>
        
        {/* Info Row */}
        <div className="flex items-center flex-wrap text-xs text-slate-400 gap-x-3 gap-y-1 mb-2">
          {primaryMarket.category && (
            <span className="flex items-center gap-1 text-purple-400">
              <Tag size={10} />
              {primaryMarket.category}
              {primaryMarket.subCategory && ` › ${primaryMarket.subCategory}`}
            </span>
          )}
          <span className="flex items-center gap-1">
            <TrendingUp size={12} />
            Vol: {totalVolume.toLocaleString()} MUSD
          </span>
          <span className="flex items-center gap-1">
            <Clock size={12} />
            {new Date(primaryMarket.endDate).toLocaleDateString()}
          </span>
        </div>
      </div>

      {/* Outcome List / Bars */}
      <div className="px-4 pb-4 space-y-2 mt-auto">
        {isGroup ? (
          // Group View: List of Rows
          <div className="space-y-2">
            {visibleMarkets.map((m) => {
              // Use outcomeLabel if set, otherwise try to extract from question pattern "Does 'X' win?"
              const label = m.outcomeLabel ||
                m.question.match(/Does ["'](.+?)["'] win/i)?.[1] ||
                m.question;
              const isResolved = m.status === 'resolved';
              const isLoser = isResolved && m.outcome === 'no';
              return (
              <div key={m.id} className={`flex items-center justify-between gap-3 ${isLoser ? 'opacity-60' : ''}`}>
                {/* Left: Name */}
                <span className="text-sm font-medium text-slate-200 truncate flex-1">
                  {label}
                </span>

                {/* Right: Resolution outcome or Percent & Buttons */}
                <div className="flex items-center gap-2">
                  {isResolved ? (
                    // Resolved: Show outcome badge
                    <span className={`px-3 py-1 rounded text-xs font-semibold text-center w-[80px] ${
                      m.outcome === 'yes'
                        ? 'bg-market-yes/20 text-market-yes border border-market-yes/30'
                        : 'bg-market-no/20 text-market-no border border-market-no/30'
                    }`}>
                      {m.outcome === 'yes' ? 'YES wins' : 'NO wins'}
                    </span>
                  ) : (
                    // Active: Show probability + buttons
                    <>
                      <span className="text-sm font-bold text-white w-10 text-right">
                        {formatProb(m.probYes)}
                      </span>

                      <div className="flex gap-1">
                        <button className="px-3 py-1 bg-market-yes/10 hover:bg-market-yes/20 border border-market-yes/30 rounded text-xs font-semibold text-market-yes transition-colors">
                          Yes
                        </button>
                        <button className="px-3 py-1 bg-market-no/10 hover:bg-market-no/20 border border-market-no/30 rounded text-xs font-semibold text-market-no transition-colors">
                          No
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
              );
            })}
            {markets.length > visibleMarkets.length && (
               <div className="text-xs text-slate-500 text-center pt-1">
                 + {markets.length - visibleMarkets.length} more options
               </div>
            )}
          </div>
        ) : (
          // Single Market View (Standard Split Bar)
          <div className="flex gap-2 items-center mt-2">
            <div className="flex-1 relative h-10 bg-emerald-900/30 rounded-md overflow-hidden border border-emerald-900/50 group-hover:border-emerald-500/50 transition-colors">
              <div
                className="absolute top-0 left-0 h-full bg-market-yes/20"
                style={{ width: primaryMarket.probYes !== null ? `${primaryMarket.probYes * 100}%` : '0%' }}
              />
              <div className="absolute inset-0 flex items-center justify-between px-3">
                <span className="text-sm font-bold text-market-yes">YES</span>
                <span className="text-sm font-bold text-slate-100">{formatProb(primaryMarket.probYes)}</span>
              </div>
            </div>

            <div className="flex-1 relative h-10 bg-rose-900/30 rounded-md overflow-hidden border border-rose-900/50 group-hover:border-rose-500/50 transition-colors">
              <div
                className="absolute top-0 left-0 h-full bg-market-no/20"
                style={{ width: primaryMarket.probNo !== null ? `${primaryMarket.probNo * 100}%` : '0%' }}
              />
              <div className="absolute inset-0 flex items-center justify-between px-3">
                <span className="text-sm font-bold text-market-no">NO</span>
                <span className="text-sm font-bold text-slate-100">{formatProb(primaryMarket.probNo)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default MarketCard;
