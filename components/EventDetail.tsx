/**
 * EventDetail Component
 * 
 * Full event view showing all outcomes with their order books,
 * probability breakdown, and trading interface.
 */

import React, { useState } from 'react';
import { 
  ArrowLeft, 
  ExternalLink, 
  Users, 
  TrendingUp,
  Clock,
  CheckCircle,
  Trophy,
} from 'lucide-react';
import ProbabilityIndicator from './ProbabilityIndicator';

export interface EventOutcomeDetail {
  index: number;
  name: string;
  probability: number; // 0-1
  marketId: string;
  tokenCategory?: string;
  volume?: number;
  lastPrice?: number;
  priceChange24h?: number;
}

export interface EventDetailData {
  id: string;
  name: string;
  description: string;
  outcomes: EventOutcomeDetail[];
  status: 'pending' | 'active' | 'resolved';
  winningOutcome?: number;
  totalVolume?: number;
  endDate?: string;
  category?: string;
  contractAddress?: string;
  createdAt?: string;
  activatedAt?: string;
  resolvedAt?: string;
  resolutionTxid?: string;
}

interface EventDetailProps {
  event: EventDetailData;
  onBack: () => void;
  onSelectOutcome?: (outcomeIndex: number) => void;
  onTrade?: (outcomeIndex: number, side: 'yes' | 'no') => void;
}

const EventDetail: React.FC<EventDetailProps> = ({
  event,
  onBack,
  onSelectOutcome,
  onTrade,
}) => {
  const [selectedOutcome, setSelectedOutcome] = useState<number | null>(null);
  
  // Calculate total probability
  const totalProbability = event.outcomes.reduce(
    (sum, outcome) => sum + outcome.probability,
    0
  );
  
  // Sort outcomes by probability
  const sortedOutcomes = [...event.outcomes].sort(
    (a, b) => b.probability - a.probability
  );
  
  // Get color for outcome based on position
  const getOutcomeColor = (index: number, isWinner?: boolean): string => {
    if (isWinner) {
      return 'from-emerald-500 to-emerald-600';
    }
    const colors = [
      'from-blue-500 to-blue-600',
      'from-purple-500 to-purple-600',
      'from-amber-500 to-amber-600',
      'from-rose-500 to-rose-600',
      'from-cyan-500 to-cyan-600',
    ];
    return colors[index % colors.length];
  };
  
  const handleOutcomeClick = (outcomeIndex: number) => {
    setSelectedOutcome(outcomeIndex);
    onSelectOutcome?.(outcomeIndex);
  };
  
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-950 to-slate-900">
      {/* Header */}
      <div className="sticky top-0 z-10 bg-slate-900/95 backdrop-blur-sm border-b border-slate-800">
        <div className="max-w-6xl mx-auto px-4 py-3">
          <div className="flex items-center gap-4">
            <button
              onClick={onBack}
              className="p-2 rounded-lg hover:bg-slate-700 transition-colors"
            >
              <ArrowLeft size={20} className="text-slate-400" />
            </button>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                {event.category && (
                  <span className="text-xs text-slate-500 uppercase tracking-wide">
                    {event.category}
                  </span>
                )}
                <span className={`text-xs px-2 py-0.5 rounded-full ${
                  event.status === 'active' 
                    ? 'bg-emerald-500/10 text-emerald-400' 
                    : event.status === 'resolved'
                      ? 'bg-slate-500/10 text-slate-400'
                      : 'bg-amber-500/10 text-amber-400'
                }`}>
                  {event.status.charAt(0).toUpperCase() + event.status.slice(1)}
                </span>
              </div>
              <h1 className="text-xl font-bold text-white mt-1">
                {event.name}
              </h1>
            </div>
            {event.contractAddress && (
              <a
                href={`https://chipnet.chaingraph.cash/address/${event.contractAddress}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-sm text-slate-400 hover:text-bch-green transition-colors"
              >
                Contract
                <ExternalLink size={14} />
              </a>
            )}
          </div>
        </div>
      </div>
      
      {/* Content */}
      <div className="max-w-6xl mx-auto px-4 py-6">
        {/* Stats Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div className="bg-slate-800/50 rounded-lg p-4 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 mb-1">
              <Users size={14} />
              <span className="text-xs">Outcomes</span>
            </div>
            <span className="text-xl font-bold text-white">
              {event.outcomes.length}
            </span>
          </div>
          
          <div className="bg-slate-800/50 rounded-lg p-4 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 mb-1">
              <TrendingUp size={14} />
              <span className="text-xs">Total Volume</span>
            </div>
            <span className="text-xl font-bold text-white">
              {event.totalVolume?.toLocaleString() || '0'} MUSD
            </span>
          </div>
          
          <div className="bg-slate-800/50 rounded-lg p-4 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 mb-1">
              <Clock size={14} />
              <span className="text-xs">Created</span>
            </div>
            <span className="text-sm font-medium text-white">
              {event.createdAt 
                ? new Date(event.createdAt).toLocaleDateString() 
                : 'Unknown'}
            </span>
          </div>
          
          <div className="bg-slate-800/50 rounded-lg p-4 border border-slate-700">
            <div className="flex items-center gap-2 text-slate-400 mb-1">
              <CheckCircle size={14} />
              <span className="text-xs">Probability Sum</span>
            </div>
            <ProbabilityIndicator total={totalProbability} size="md" />
          </div>
        </div>
        
        {/* Description */}
        {event.description && (
          <div className="bg-slate-800/30 rounded-lg p-4 border border-slate-700 mb-6">
            <p className="text-slate-300 text-sm">{event.description}</p>
          </div>
        )}
        
        {/* Winner Banner (if resolved) */}
        {event.status === 'resolved' && event.winningOutcome !== undefined && (
          <div className="bg-gradient-to-r from-emerald-500/20 to-emerald-600/20 border border-emerald-500/30 rounded-xl p-6 mb-6">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-emerald-500/20 rounded-full">
                <Trophy size={32} className="text-emerald-400" />
              </div>
              <div>
                <span className="text-sm text-emerald-300">Winning Outcome</span>
                <h2 className="text-2xl font-bold text-white">
                  {event.outcomes[event.winningOutcome]?.name || `Outcome ${event.winningOutcome}`}
                </h2>
              </div>
              {event.resolutionTxid && (
                <a
                  href={`https://chipnet.chaingraph.cash/tx/${event.resolutionTxid}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto flex items-center gap-1 text-sm text-emerald-400 hover:text-emerald-300 transition-colors"
                >
                  View TX
                  <ExternalLink size={14} />
                </a>
              )}
            </div>
          </div>
        )}
        
        {/* Outcomes Grid */}
        <div className="mb-6">
          <h2 className="text-lg font-semibold text-white mb-4">
            {event.status === 'resolved' ? 'Final Results' : 'All Outcomes'}
          </h2>
          
          <div className="grid gap-4">
            {sortedOutcomes.map((outcome, idx) => {
              const isWinner = event.status === 'resolved' && 
                event.winningOutcome === outcome.index;
              const isLoser = event.status === 'resolved' && 
                event.winningOutcome !== outcome.index;
              
              return (
                <div
                  key={outcome.marketId}
                  onClick={() => !isLoser && handleOutcomeClick(outcome.index)}
                  className={`
                    relative overflow-hidden rounded-xl border transition-all
                    ${isWinner 
                      ? 'border-emerald-500/50 bg-emerald-500/10' 
                      : isLoser
                        ? 'border-slate-700 bg-slate-800/30 opacity-50 cursor-not-allowed'
                        : selectedOutcome === outcome.index
                          ? 'border-bch-green bg-slate-800 cursor-pointer'
                          : 'border-slate-700 bg-slate-800/50 hover:border-slate-600 cursor-pointer'
                    }
                  `}
                >
                  {/* Progress bar background */}
                  <div
                    className={`absolute inset-0 opacity-20 bg-gradient-to-r ${getOutcomeColor(idx, isWinner)}`}
                    style={{ width: `${Math.min(outcome.probability * 100, 100)}%` }}
                  />
                  
                  {/* Content */}
                  <div className="relative p-4">
                    <div className="flex items-center justify-between">
                      {/* Left: Name and index */}
                      <div className="flex items-center gap-3">
                        <span className={`
                          w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold
                          ${isWinner 
                            ? 'bg-emerald-500 text-white' 
                            : 'bg-slate-700 text-slate-300'
                          }
                        `}>
                          {isWinner ? '🏆' : outcome.index + 1}
                        </span>
                        <div>
                          <span className="font-semibold text-white">
                            {outcome.name}
                          </span>
                          {outcome.volume !== undefined && (
                            <span className="block text-xs text-slate-400">
                              Vol: {outcome.volume.toLocaleString()} MUSD
                            </span>
                          )}
                        </div>
                      </div>
                      
                      {/* Right: Probability and actions */}
                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <span className="text-2xl font-bold text-white">
                            {Math.round(outcome.probability * 100)}%
                          </span>
                          {outcome.priceChange24h !== undefined && (
                            <span className={`block text-xs ${
                              outcome.priceChange24h >= 0 
                                ? 'text-emerald-400' 
                                : 'text-rose-400'
                            }`}>
                              {outcome.priceChange24h >= 0 ? '+' : ''}
                              {outcome.priceChange24h.toFixed(1)}% 24h
                            </span>
                          )}
                        </div>
                        
                        {/* Trade buttons (only for active events) */}
                        {event.status === 'active' && onTrade && (
                          <div className="flex gap-2">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onTrade(outcome.index, 'yes');
                              }}
                              className="px-4 py-2 bg-market-yes/10 hover:bg-market-yes/20 border border-market-yes/30 rounded-lg text-sm font-semibold text-market-yes transition-colors"
                            >
                              Buy Yes
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                onTrade(outcome.index, 'no');
                              }}
                              className="px-4 py-2 bg-market-no/10 hover:bg-market-no/20 border border-market-no/30 rounded-lg text-sm font-semibold text-market-no transition-colors"
                            >
                              Buy No
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        
        {/* Probability Chart Placeholder */}
        <div className="bg-slate-800/30 rounded-xl border border-slate-700 p-6 text-center text-slate-400">
          <p className="text-sm">
            Probability history chart will appear here once trading begins.
          </p>
        </div>
      </div>
    </div>
  );
};

export default EventDetail;
