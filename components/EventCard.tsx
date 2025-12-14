/**
 * EventCard Component
 * 
 * Displays a multi-outcome event with all outcomes and their probabilities.
 * Shows arbitrage indicator when probabilities don't sum to ~100%.
 */

import React from 'react';
import { TrendingUp, Clock, Users } from 'lucide-react';
import ProbabilityIndicator from './ProbabilityIndicator';

export interface EventOutcome {
  index: number;
  name: string;
  probability: number; // 0-1
  marketId: string;
  volume?: number;
}

export interface PredictionEvent {
  id: string;
  name: string;
  description: string;
  outcomes: EventOutcome[];
  status: 'pending' | 'active' | 'resolved';
  winningOutcome?: number;
  totalVolume?: number;
  endDate?: string;
  category?: string;
}

interface EventCardProps {
  event: PredictionEvent;
  onClick: (eventId: string) => void;
}

const EventCard: React.FC<EventCardProps> = ({ event, onClick }) => {
  // Calculate total probability
  const totalProbability = event.outcomes.reduce(
    (sum, outcome) => sum + outcome.probability,
    0
  );
  
  // Sort outcomes by probability (highest first)
  const sortedOutcomes = [...event.outcomes].sort(
    (a, b) => b.probability - a.probability
  );
  
  // Show top 3 outcomes, with indicator if more exist
  const visibleOutcomes = sortedOutcomes.slice(0, 3);
  const hiddenCount = sortedOutcomes.length - 3;
  
  // Get outcome colors based on index
  const getOutcomeColor = (index: number): string => {
    const colors = [
      'bg-emerald-500/20 border-emerald-500/30 text-emerald-400',
      'bg-blue-500/20 border-blue-500/30 text-blue-400',
      'bg-amber-500/20 border-amber-500/30 text-amber-400',
      'bg-purple-500/20 border-purple-500/30 text-purple-400',
      'bg-rose-500/20 border-rose-500/30 text-rose-400',
    ];
    return colors[index % colors.length];
  };
  
  return (
    <div
      onClick={() => onClick(event.id)}
      className="group bg-market-card border border-slate-700 rounded-xl overflow-hidden cursor-pointer hover:border-slate-500 transition-all hover:shadow-lg hover:shadow-slate-900/50 flex flex-col"
    >
      {/* Header */}
      <div className="p-4 pb-2">
        {/* Category & Status */}
        <div className="flex items-center justify-between mb-2">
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
        
        {/* Title */}
        <h3 className="text-base font-semibold text-slate-100 group-hover:text-bch-green transition-colors line-clamp-2 mb-2">
          {event.name}
        </h3>
        
        {/* Info Row */}
        <div className="flex items-center text-xs text-slate-400 gap-3 mb-2">
          {event.totalVolume !== undefined && (
            <span className="flex items-center gap-1">
              <TrendingUp size={12} />
              Vol: {event.totalVolume.toLocaleString()} MUSD
            </span>
          )}
          <span className="flex items-center gap-1">
            <Users size={12} />
            {event.outcomes.length} outcomes
          </span>
          {event.endDate && (
            <span className="flex items-center gap-1">
              <Clock size={12} />
              {new Date(event.endDate).toLocaleDateString()}
            </span>
          )}
        </div>
        
        {/* Probability Indicator */}
        {event.status === 'active' && (
          <div className="mb-2">
            <ProbabilityIndicator total={totalProbability} size="sm" />
          </div>
        )}
      </div>
      
      {/* Outcomes */}
      <div className="px-4 pb-4 space-y-2 mt-auto">
        {event.status === 'resolved' && event.winningOutcome !== undefined ? (
          // Show winning outcome prominently
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-emerald-400 font-medium">🏆 Winner:</span>
                <span className="text-white font-semibold">
                  {event.outcomes[event.winningOutcome]?.name || `Outcome ${event.winningOutcome}`}
                </span>
              </div>
            </div>
          </div>
        ) : (
          // Show all outcomes with probabilities
          <div className="space-y-2">
            {visibleOutcomes.map((outcome, idx) => (
              <div
                key={outcome.marketId}
                className="flex items-center justify-between gap-3"
              >
                {/* Outcome name */}
                <span className="text-sm font-medium text-slate-200 truncate flex-1">
                  {outcome.name}
                </span>
                
                {/* Probability bar and value */}
                <div className="flex items-center gap-2 w-32">
                  {/* Mini progress bar */}
                  <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        idx === 0 ? 'bg-emerald-500' : 
                        idx === 1 ? 'bg-blue-500' : 'bg-amber-500'
                      }`}
                      style={{ width: `${Math.min(outcome.probability * 100, 100)}%` }}
                    />
                  </div>
                  
                  {/* Percentage */}
                  <span className="text-sm font-bold text-white w-12 text-right">
                    {Math.round(outcome.probability * 100)}%
                  </span>
                </div>
              </div>
            ))}
            
            {hiddenCount > 0 && (
              <div className="text-xs text-slate-500 text-center pt-1">
                + {hiddenCount} more outcome{hiddenCount > 1 ? 's' : ''}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default EventCard;
