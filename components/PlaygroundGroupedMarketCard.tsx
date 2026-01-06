import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StoredMarket } from '../src/services/coordinatorApi';
import { TrendingUp, Clock, ExternalLink, Gavel, Trophy, Loader2, Tag } from 'lucide-react';
import type { MarketPrice, MarketVolume } from '../src/services/orderBookApi';

interface PlaygroundGroupedMarketCardProps {
  markets: StoredMarket[];
  priceData: Map<string, MarketPrice>;
  volumeData: Map<string, MarketVolume>;
  onResolve: (marketId: string, outcome: 0 | 1) => Promise<void>;
  isResolving: boolean;
}

/** Extract outcome label from question "Does 'X' win?" */
const getOutcomeLabel = (question: string): string => {
  const match = question.match(/Does ["'](.+?)["'] win/i);
  return match ? match[1] : question;
};

/** Format probability: shows "X%" or "-" if no data */
const formatProb = (prob: number | null): string => {
  if (prob === null) return '-';
  return `${Math.round(prob * 100)}%`;
};

const PlaygroundGroupedMarketCard: React.FC<PlaygroundGroupedMarketCardProps> = ({
  markets,
  priceData,
  volumeData,
  onResolve,
  isResolving,
}) => {
  const navigate = useNavigate();
  const [selectedWinner, setSelectedWinner] = useState<string>('');
  const [isResolvingGroup, setIsResolvingGroup] = useState(false);
  const [hoveredButton, setHoveredButton] = useState<string | null>(null); // e.g., "marketId-yes" or "marketId-no"

  // Sort markets by linkedOutcomeIndex if available, otherwise by probability
  // This ensures the first outcome (home team, first option) is always first
  const sortedMarkets = [...markets].sort((a, b) => {
    if (a.linkedOutcomeIndex !== undefined && b.linkedOutcomeIndex !== undefined) {
      return a.linkedOutcomeIndex - b.linkedOutcomeIndex;
    }
    const aPrice = priceData.get(a.id)?.yesPrice ?? -1;
    const bPrice = priceData.get(b.id)?.yesPrice ?? -1;
    return bPrice - aPrice;
  });

  // Primary market for metadata and navigation (first in sorted order)
  const primaryMarket = sortedMarkets[0];

  // Get group name from market metadata or derive from questions
  const groupName = primaryMarket.groupName ||
    (markets.length > 1 ? 'Linked Markets' : primaryMarket.question);

  // Calculate total volume across all markets
  const totalVolume = markets.reduce((acc, m) => {
    const vol = volumeData.get(m.id)?.totalVolume ?? 0;
    return acc + vol;
  }, 0);

  // Check overall group status
  const allResolved = markets.every(m => m.status === 'resolved');
  const anyResolved = markets.some(m => m.status === 'resolved');
  const activeMarkets = markets.filter(m => m.status === 'active');

  // Find the winner if resolved
  const winnerMarket = markets.find(m => m.status === 'resolved' && m.outcome === 'yes');

  const handleCardClick = () => {
    navigate(`/market/${primaryMarket.id}`);
  };

  const handleResolveGroup = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectedWinner) return;

    setIsResolvingGroup(true);
    try {
      // Resolve winner as YES (1)
      await onResolve(selectedWinner, 1);

      // Resolve all others as NO (0)
      for (const market of markets) {
        if (market.id !== selectedWinner && market.status === 'active') {
          await onResolve(market.id, 0);
        }
      }
    } finally {
      setIsResolvingGroup(false);
      setSelectedWinner('');
    }
  };

  return (
    <div
      onClick={handleCardClick}
      className="group bg-market-card border border-slate-700 rounded-xl overflow-hidden cursor-pointer hover:border-slate-500 transition-all hover:shadow-lg hover:shadow-slate-900/50 flex flex-col"
    >
      <div className="p-4 pb-2">
        {/* Header */}
        <div className="mb-2">
          <h3 className="text-base font-semibold text-slate-100 group-hover:text-bch-green transition-colors line-clamp-2">
            {groupName}
          </h3>
        </div>

        {/* Status Badge + Info Row */}
        <div className="flex items-center justify-between text-xs text-slate-400 mb-3">
          <div className="flex items-center flex-wrap gap-x-3 gap-y-1">
            {primaryMarket.category && (
              <span className="flex items-center gap-1 text-purple-400">
                <Tag size={10} />
                {primaryMarket.category}
                {primaryMarket.subcategory && ` › ${primaryMarket.subcategory}`}
              </span>
            )}
            <span className="flex items-center gap-1">
              <TrendingUp size={12} />
              Vol: {totalVolume.toLocaleString()} MUSD
            </span>
            <span className="flex items-center gap-1">
              <Clock size={12} />
              {new Date(primaryMarket.createdAt).toLocaleDateString()}
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 ${
              allResolved
                ? 'bg-purple-500/20 text-purple-400'
                : anyResolved
                ? 'bg-yellow-500/20 text-yellow-400'
                : 'bg-blue-500/20 text-blue-400'
            }`}
          >
            {allResolved && <Trophy size={12} />}
            {allResolved
              ? 'Resolved'
              : anyResolved
              ? 'Partial'
              : 'Active'}
          </span>
        </div>
      </div>

      {/* Outcomes List */}
      <div className="px-4 pb-3 mt-auto">
        {allResolved && winnerMarket ? (
          // All resolved: Show winner banner
          <div className="relative h-10 bg-green-500/20 rounded-md overflow-hidden border border-green-500/50">
            <div className="absolute inset-0 flex items-center justify-center gap-2">
              <Trophy size={16} className="text-green-400" />
              <span className="font-bold text-green-400">
                {getOutcomeLabel(winnerMarket.question)} WINS
              </span>
            </div>
          </div>
        ) : (
          // Show outcome rows
          <div className="space-y-0.5">
            {sortedMarkets.map((m) => {
              const label = getOutcomeLabel(m.question);
              const price = priceData.get(m.id);
              const probYes = price?.yesPrice ?? null;
              const isResolved = m.status === 'resolved';
              const isWinner = isResolved && m.outcome === 'yes';
              const isLoser = isResolved && m.outcome === 'no';

              return (
                <div
                  key={m.id}
                  className={`flex items-center justify-between gap-2 px-2 py-0.5 rounded ${
                    isWinner
                      ? 'bg-green-500/10 border border-green-500/30'
                      : isLoser
                      ? 'bg-slate-800/50 opacity-50'
                      : 'bg-slate-800/30'
                  }`}
                >
                  {/* Left: Name */}
                  <span className={`text-sm font-medium truncate flex-1 ${
                    isWinner ? 'text-green-400' : isLoser ? 'text-slate-500' : 'text-slate-200'
                  }`}>
                    {label}
                    {isWinner && <Trophy size={12} className="inline ml-1.5 text-green-400" />}
                  </span>

                  {/* Right: Percent & Buttons */}
                  <div className="flex items-center gap-2">
                    {(() => {
                      // Determine which probability to show based on hover state
                      const isHoveringYes = hoveredButton === `${m.id}-yes`;
                      const isHoveringNo = hoveredButton === `${m.id}-no`;
                      const probNo = probYes !== null ? 1 - probYes : null;

                      let displayProb = probYes;
                      let probColor = isWinner ? 'text-green-400' : isLoser ? 'text-slate-500' : 'text-white';

                      if (isHoveringYes) {
                        displayProb = probYes;
                        probColor = 'text-market-yes';
                      } else if (isHoveringNo) {
                        displayProb = probNo;
                        probColor = 'text-market-no';
                      }

                      return (
                        <span className={`text-sm font-bold w-10 text-right transition-colors ${probColor}`}>
                          {formatProb(displayProb)}
                        </span>
                      );
                    })()}

                    {!isResolved && (
                      <div className="flex gap-1">
                        <button
                          className="px-2.5 py-1 bg-market-yes/10 hover:bg-market-yes/20 border border-market-yes/30 rounded text-xs font-semibold text-market-yes transition-colors"
                          onMouseEnter={() => setHoveredButton(`${m.id}-yes`)}
                          onMouseLeave={() => setHoveredButton(null)}
                        >
                          Yes
                        </button>
                        <button
                          className="px-2.5 py-1 bg-market-no/10 hover:bg-market-no/20 border border-market-no/30 rounded text-xs font-semibold text-market-no transition-colors"
                          onMouseEnter={() => setHoveredButton(`${m.id}-no`)}
                          onMouseLeave={() => setHoveredButton(null)}
                        >
                          No
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Resolve Section (Active markets only) */}
      {activeMarkets.length > 0 && (
        <div
          className="px-4 pb-3"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="p-2 bg-purple-500/10 border border-purple-500/30 rounded-lg">
            <div className="flex items-center gap-2">
              <Gavel className="text-purple-400" size={14} />
              <select
                value={selectedWinner}
                onChange={(e) => setSelectedWinner(e.target.value)}
                className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500/50"
              >
                <option value="">Select winner...</option>
                {activeMarkets.map((m) => (
                  <option key={m.id} value={m.id}>
                    {getOutcomeLabel(m.question)} wins
                  </option>
                ))}
              </select>
              <button
                onClick={handleResolveGroup}
                disabled={isResolving || isResolvingGroup || !selectedWinner}
                className="px-3 py-1 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded text-white text-xs font-medium transition-colors flex items-center gap-1"
              >
                {isResolving || isResolvingGroup ? (
                  <Loader2 className="animate-spin" size={12} />
                ) : (
                  <Gavel size={12} />
                )}
                Resolve All
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer: Explorer Link */}
      <div className="px-4 pb-3 flex justify-end">
        {primaryMarket.contractAddress ? (
          <a
            href={`https://chipnet.imaginary.cash/address/${primaryMarket.contractAddress}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
          >
            Explorer <ExternalLink size={10} />
          </a>
        ) : (
          <span className="text-xs text-slate-500">{markets.length} outcomes</span>
        )}
      </div>
    </div>
  );
};

export default PlaygroundGroupedMarketCard;
