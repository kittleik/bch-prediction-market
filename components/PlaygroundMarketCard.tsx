import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { StoredMarket } from '../src/services/coordinatorApi';
import { TrendingUp, Clock, ExternalLink, Gavel, Trophy, Loader2, Pencil } from 'lucide-react';

interface PlaygroundMarketCardProps {
  market: StoredMarket;
  yesPrice: number | null;
  noPrice: number | null;
  volume?: number;
  onResolve?: (marketId: string, outcome: 0 | 1) => Promise<void>;
  isResolving?: boolean;
  onEdit?: (market: StoredMarket) => void;
  showExplorerLink?: boolean;
}

const PlaygroundMarketCard: React.FC<PlaygroundMarketCardProps> = ({
  market,
  yesPrice,
  noPrice,
  volume = 0,
  onResolve,
  isResolving,
  onEdit,
  showExplorerLink = true,
}) => {
  const navigate = useNavigate();
  const [selectedOutcome, setSelectedOutcome] = useState<0 | 1 | null>(null);

  // Check if we have real price data from trades
  const hasPriceData = yesPrice !== null || noPrice !== null;

  // Use actual prices when available
  const probYes = yesPrice ?? 0;
  const probNo = noPrice ?? 0;

  const handleResolve = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (selectedOutcome === null) return;
    await onResolve(market.id, selectedOutcome);
  };

  const handleCardClick = () => {
    navigate(`/market/${market.id}`);
  };

  return (
    <div
      onClick={handleCardClick}
      className="group bg-market-card border border-slate-700 rounded-xl overflow-hidden cursor-pointer hover:border-slate-500 transition-all hover:shadow-lg hover:shadow-slate-900/50 flex flex-col"
    >
      <div className="p-4 pb-2">
        {/* Title */}
        <div className="flex items-start gap-2 mb-2">
          <h3 className="text-base font-semibold text-slate-100 group-hover:text-bch-green transition-colors line-clamp-2 flex-1">
            {market.question}
          </h3>
          {onEdit && (
            <button
              onClick={(e) => { e.stopPropagation(); onEdit(market); }}
              className="text-slate-500 hover:text-blue-400 transition-colors flex-shrink-0 mt-0.5"
              title="Edit metadata"
            >
              <Pencil size={14} />
            </button>
          )}
        </div>

        {/* Status Badge + Info Row */}
        <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <TrendingUp size={12} />
              Vol: {volume.toLocaleString()} MUSD
            </span>
            <span className="flex items-center gap-1">
              <Clock size={12} />
              {new Date(market.createdAt).toLocaleDateString()}
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 ${
              market.status === 'resolved'
                ? market.outcome === 'yes'
                  ? 'bg-green-500/20 text-green-400'
                  : 'bg-red-500/20 text-red-400'
                : market.status === 'active'
                ? 'bg-blue-500/20 text-blue-400'
                : 'bg-yellow-500/20 text-yellow-400'
            }`}
          >
            {market.status === 'resolved' && <Trophy size={12} />}
            {market.status === 'pending'
              ? 'pending'
              : market.status === 'resolved'
              ? `${market.outcome?.toUpperCase()} wins`
              : 'active'}
          </span>
        </div>
      </div>

      {/* YES/NO Split Bars */}
      <div className="px-4 pb-3 space-y-2 mt-auto">
        {market.status === 'resolved' ? (
          // Resolved: Show winner banner
          <div
            className={`relative h-10 rounded-md overflow-hidden border ${
              market.outcome === 'yes'
                ? 'bg-green-500/20 border-green-500/50'
                : 'bg-red-500/20 border-red-500/50'
            }`}
          >
            <div className="absolute inset-0 flex items-center justify-center gap-2">
              <Trophy
                size={16}
                className={market.outcome === 'yes' ? 'text-green-400' : 'text-red-400'}
              />
              <span
                className={`font-bold ${
                  market.outcome === 'yes' ? 'text-green-400' : 'text-red-400'
                }`}
              >
                {market.outcome?.toUpperCase()} WINS
              </span>
            </div>
          </div>
        ) : hasPriceData ? (
          // Active with trades: Show probability bars (clickable)
          <div className="flex gap-2 items-center">
            <button
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/market/${market.id}`, { state: { initialMode: 'buy', initialSide: 'yes' } });
              }}
              className="flex-1 relative h-10 bg-emerald-900/30 rounded-md overflow-hidden border border-emerald-900/50 hover:border-emerald-500/50 transition-colors cursor-pointer"
            >
              <div
                className="absolute top-0 left-0 h-full bg-market-yes/20"
                style={{ width: `${probYes * 100}%` }}
              />
              <div className="absolute inset-0 flex items-center justify-between px-3">
                <span className="text-sm font-bold text-market-yes">YES</span>
                <span className="text-sm font-bold text-slate-100">
                  {Math.round(probYes * 100)}%
                </span>
              </div>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/market/${market.id}`, { state: { initialMode: 'buy', initialSide: 'no' } });
              }}
              className="flex-1 relative h-10 bg-rose-900/30 rounded-md overflow-hidden border border-rose-900/50 hover:border-rose-500/50 transition-colors cursor-pointer"
            >
              <div
                className="absolute top-0 left-0 h-full bg-market-no/20"
                style={{ width: `${probNo * 100}%` }}
              />
              <div className="absolute inset-0 flex items-center justify-between px-3">
                <span className="text-sm font-bold text-market-no">NO</span>
                <span className="text-sm font-bold text-slate-100">
                  {Math.round(probNo * 100)}%
                </span>
              </div>
            </button>
          </div>
        ) : (
          // No trades yet: Show placeholder (clickable)
          <div className="flex gap-2 items-center">
            <button
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/market/${market.id}`, { state: { initialMode: 'buy', initialSide: 'yes' } });
              }}
              className="flex-1 relative h-10 bg-emerald-900/20 rounded-md overflow-hidden border border-emerald-900/30 border-dashed hover:border-emerald-500/50 transition-colors cursor-pointer"
            >
              <div className="absolute inset-0 flex items-center justify-between px-3">
                <span className="text-sm font-bold text-market-yes/60">YES</span>
                <span className="text-xs text-slate-500">—</span>
              </div>
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/market/${market.id}`, { state: { initialMode: 'buy', initialSide: 'no' } });
              }}
              className="flex-1 relative h-10 bg-rose-900/20 rounded-md overflow-hidden border border-rose-900/30 border-dashed hover:border-rose-500/50 transition-colors cursor-pointer"
            >
              <div className="absolute inset-0 flex items-center justify-between px-3">
                <span className="text-sm font-bold text-market-no/60">NO</span>
                <span className="text-xs text-slate-500">—</span>
              </div>
            </button>
          </div>
        )}
        {!hasPriceData && market.status !== 'resolved' && (
          <p className="text-xs text-slate-500 text-center">No trades yet</p>
        )}
      </div>

      {/* Resolve Section (Active markets only, when onResolve provided) */}
      {onResolve && market.status === 'active' && (
        <div
          className="px-4 pb-3"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="p-2 bg-purple-500/10 border border-purple-500/30 rounded-lg">
            <div className="flex items-center gap-2">
              <Gavel className="text-purple-400" size={14} />
              <select
                value={selectedOutcome ?? ''}
                onChange={(e) => setSelectedOutcome(parseInt(e.target.value) as 0 | 1)}
                className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white text-xs focus:outline-none focus:ring-1 focus:ring-purple-500/50"
              >
                <option value="">Resolve...</option>
                <option value="1">YES wins</option>
                <option value="0">NO wins</option>
              </select>
              <button
                onClick={handleResolve}
                disabled={isResolving || selectedOutcome === null}
                className="px-3 py-1 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded text-white text-xs font-medium transition-colors flex items-center gap-1"
              >
                {isResolving ? (
                  <Loader2 className="animate-spin" size={12} />
                ) : (
                  <Gavel size={12} />
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer: Explorer Link */}
      {showExplorerLink && (
        <div className="px-4 pb-3 flex justify-end">
          {market.contractAddress ? (
            <a
              href={`https://chipnet.chaingraph.cash/address/${market.contractAddress}`}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
            >
              Explorer <ExternalLink size={10} />
            </a>
          ) : (
            <span className="text-xs text-slate-500">Awaiting first trade</span>
          )}
        </div>
      )}
    </div>
  );
};

export default PlaygroundMarketCard;
