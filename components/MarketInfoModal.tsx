
import React, { useState, useEffect } from 'react';
import { X, Info, CheckCircle, XCircle, Scale, Tag, Layers } from 'lucide-react';
import { Market } from '../types';
import Button from './Button';

interface MarketInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  market: Market;
  relatedMarkets: Market[];
}

const MarketInfoModal: React.FC<MarketInfoModalProps> = ({ isOpen, onClose, market, relatedMarkets }) => {
  // Combine current market and related markets, then sort
  const allMarkets = [market, ...relatedMarkets].sort((a, b) => {
    if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
      return a.sortOrder - b.sortOrder;
    }
    return b.probYes - a.probYes;
  });

  // State to track which outcome rule is being viewed inside the modal
  // Default to the currently selected market from the detail view
  const [selectedOutcomeId, setSelectedOutcomeId] = useState<string>(market.id);

  // Sync state with prop when modal opens or market changes
  useEffect(() => {
    if (isOpen) {
      setSelectedOutcomeId(market.id);
    }
  }, [isOpen, market.id]);

  const activeMarket = allMarkets.find(m => m.id === selectedOutcomeId) || market;
  
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      />

      {/* Modal Content */}
      <div className="relative bg-market-card border border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Header */}
        <div className="flex justify-between items-center p-5 border-b border-slate-700/50 bg-slate-800/30">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Info className="text-slate-400" size={20} />
            Market Rules
          </h2>
          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          
          {/* Outcome Selector (if multiple outcomes exist) */}
          {allMarkets.length > 1 && (
            <div className="mb-6">
              <label className="text-xs text-slate-400 font-semibold uppercase tracking-wider mb-2 block">
                Select Outcome to view rules
              </label>
              <div className="flex flex-wrap gap-2">
                {allMarkets.map((m) => {
                  const isActive = m.id === selectedOutcomeId;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setSelectedOutcomeId(m.id)}
                      className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all border ${
                        isActive 
                          ? 'bg-slate-700 text-white border-slate-600' 
                          : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:bg-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {m.outcomeLabel || m.question}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Rules Content */}
          <div className="space-y-6">
            
            {/* Resolves to YES */}
            <div className="bg-emerald-900/10 border border-emerald-900/30 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2 text-emerald-400 font-semibold text-sm uppercase tracking-wide">
                <CheckCircle size={16} />
                Resolves to YES
              </div>
              <p className="text-slate-200 text-sm leading-relaxed">
                {activeMarket.description}
              </p>
            </div>

            {/* Resolves to NO */}
            <div className="bg-rose-900/10 border border-rose-900/30 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2 text-rose-400 font-semibold text-sm uppercase tracking-wide">
                <XCircle size={16} />
                Resolves to NO
              </div>
              <p className="text-slate-200 text-sm leading-relaxed">
                This market resolves to <strong>NO</strong> if the condition for "Yes" is not met by the resolution date.
                <br/><br/>
                For sports events, this typically means the specified team/fighter did not win (they lost or drew), or the specific prop condition was not achieved.
              </p>
            </div>

            {/* Resolution Criteria (if available) */}
            {activeMarket.resolutionCriteria && (
              <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2 text-slate-300 font-semibold text-sm uppercase tracking-wide">
                  <Scale size={16} />
                  Resolution Criteria
                </div>
                <p className="text-slate-200 text-sm leading-relaxed whitespace-pre-wrap">
                  {activeMarket.resolutionCriteria}
                </p>
              </div>
            )}

            {/* Metadata */}
            <div className="pt-4 border-t border-slate-700 text-xs text-slate-500 space-y-2">
              {/* Category */}
              {activeMarket.category && (
                <p className="flex justify-between items-center">
                  <span className="flex items-center gap-1.5">
                    <Tag size={12} />
                    Category:
                  </span>
                  <span className="text-purple-400">
                    {activeMarket.category}
                    {activeMarket.subCategory && ` › ${activeMarket.subCategory}`}
                  </span>
                </p>
              )}

              {/* Group Info */}
              {activeMarket.isPartOfGroup && activeMarket.totalOutcomes && (
                <p className="flex justify-between items-center">
                  <span className="flex items-center gap-1.5">
                    <Layers size={12} />
                    Market Group:
                  </span>
                  <span className="text-blue-400">
                    {activeMarket.totalOutcomes} possible outcomes
                  </span>
                </p>
              )}

              <p className="flex justify-between">
                <span>Oracle Source:</span>
                <span className="text-slate-300">Oracle.cash (SportsDataIO)</span>
              </p>
              <p className="flex justify-between">
                <span>Resolution Date:</span>
                <span className="text-slate-300">
                  {new Date(activeMarket.resolutionDate || activeMarket.endDate).toLocaleString()}
                </span>
              </p>
              <p className="flex justify-between">
                <span>Contract ID:</span>
                <span className="font-mono text-slate-400 truncate ml-4">{activeMarket.id}</span>
              </p>
            </div>

          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-700/50 bg-slate-800/30 flex justify-end">
           <Button onClick={onClose} variant="secondary">
             Close
           </Button>
        </div>
      </div>
    </div>
  );
};

export default MarketInfoModal;
