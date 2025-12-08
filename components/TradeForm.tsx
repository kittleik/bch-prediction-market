
import React, { useState, useRef, useEffect } from 'react';
import Button from './Button';
import { Market, OutcomeType } from '../types';
import { Info, Wallet, ChevronDown, Check } from 'lucide-react';

interface TradeFormProps {
  market: Market;
  relatedMarkets?: Market[];
  onNavigate?: (id: string) => void;
  onOpenInfo?: () => void;
  selectedSide?: OutcomeType;
  onSideChange?: (side: OutcomeType) => void;
}

const TradeForm: React.FC<TradeFormProps> = ({ 
  market, 
  relatedMarkets = [], 
  onNavigate, 
  onOpenInfo,
  selectedSide = OutcomeType.YES,
  onSideChange 
}) => {
  // Use props if available, otherwise internal state (fallback)
  const [internalSide, setInternalSide] = useState<OutcomeType>(OutcomeType.YES);
  const outcome = onSideChange ? selectedSide : internalSide;
  const setOutcome = (side: OutcomeType) => {
    if (onSideChange) {
      onSideChange(side);
    } else {
      setInternalSide(side);
    }
  };

  const [mode, setMode] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState<string>('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const price = outcome === OutcomeType.YES ? market.probYes : market.probNo;
  const potentialReturn = amount ? (parseFloat(amount) / price).toFixed(2) : '0.00';
  const potentialProfit = amount ? (parseFloat(potentialReturn) - parseFloat(amount)).toFixed(2) : '0.00';
  const roi = amount ? (((parseFloat(potentialReturn) - parseFloat(amount)) / parseFloat(amount)) * 100).toFixed(0) : '0';

  // Sort by sortOrder if present, otherwise by ID
  const allMarkets = [market, ...relatedMarkets].sort((a, b) => {
    if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
      return a.sortOrder - b.sortOrder;
    }
    // If no sort order, sort by probability descending (favorites first)
    return b.probYes - a.probYes;
  });

  const isManyOptions = allMarkets.length > 3;
  const isSingleMarket = allMarkets.length === 1;

  // Click outside listener for dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Calculate Headline text
  const headlineText = market.outcomeLabel 
    ? (market.outcomeLabel === 'Draw' ? market.outcomeLabel : `${market.outcomeLabel} Win`)
    : market.question;

  return (
    <div className="bg-market-card border border-slate-700 rounded-xl flex flex-col h-auto overflow-hidden">
      
      {/* MARKET SELECTOR AREA - Only show when there are multiple markets */}
      {!isSingleMarket && (
        <div className="border-b border-slate-700 bg-slate-800/50">
          
          {isManyOptions ? (
            // DROPDOWN for many options
            <div className="p-4" ref={dropdownRef}>
               <label className="text-xs text-slate-400 font-semibold uppercase tracking-wider mb-2 block">
                 Select Outcome
               </label>
               <div className="relative">
                 <button
                   onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                   className="w-full flex items-center justify-between bg-slate-900 border border-slate-700 hover:border-slate-500 text-white py-3 px-4 rounded-lg transition-all"
                 >
                   <span className="font-medium flex items-center gap-2">
                     <span 
                       className="w-3 h-3 rounded-full flex-shrink-0"
                       style={{ backgroundColor: market.color || '#3B82F6' }}
                     />
                     {market.outcomeLabel || market.question}
                     <span className="text-slate-400 text-sm font-normal">
                       ({Math.round(market.probYes * 100)}%)
                     </span>
                   </span>
                   <ChevronDown size={16} className={`text-slate-400 transition-transform ${isDropdownOpen ? 'rotate-180' : ''}`} />
                 </button>

                 {isDropdownOpen && (
                   <div className="absolute top-full left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-20">
                     {allMarkets.map((m, index) => {
                       // Determine color for the dot
                       let dotColor = m.color || '#3B82F6';
                       if (!m.color) {
                         if (m.outcomeLabel === 'Draw' || m.question?.includes('Draw')) {
                           dotColor = '#64748b';
                         } else if (index === 1 && allMarkets.length > 2) {
                           dotColor = '#F59E0B';
                         }
                       }
                       
                       return (
                         <button
                           key={m.id}
                           onClick={() => {
                             onNavigate?.(m.id);
                             setIsDropdownOpen(false);
                           }}
                           className={`w-full text-left px-4 py-3 text-sm flex items-center justify-between hover:bg-slate-700 transition-colors ${
                             m.id === market.id ? 'bg-slate-700/50 text-bch-green' : 'text-slate-200'
                           }`}
                         >
                           <span className="flex items-center gap-2">
                             <span 
                               className="w-3 h-3 rounded-full flex-shrink-0"
                               style={{ backgroundColor: dotColor }}
                             />
                             {m.outcomeLabel || m.groupTitle || m.question}
                           </span>
                           <div className="flex items-center gap-3">
                             <span className="font-mono text-slate-400">{Math.round(m.probYes * 100)}%</span>
                             {m.id === market.id && <Check size={14} />}
                           </div>
                         </button>
                       );
                     })}
                   </div>
                 )}
               </div>
            </div>
          ) : (
            // FULL WIDTH TABS for <= 3 options
            // Using grid to split width equally
            <div className="grid" style={{ gridTemplateColumns: `repeat(${allMarkets.length}, minmax(0, 1fr))` }}>
              {allMarkets.map((m, index) => {
                const isActive = m.id === market.id;
                // Determine border classes based on index to create separators
                const borderClass = index !== allMarkets.length - 1 ? 'border-r border-slate-700' : '';
                
                // Determine active color
                let activeColor = '#3B82F6'; // Default Blue
                if (m.color) {
                  activeColor = m.color;
                } else if (m.outcomeLabel === 'Draw' || m.question.includes('Draw')) {
                  activeColor = '#64748b'; // Slate Gray
                } else {
                   // Fallback scheme for 2 options: Blue vs Orange
                   if (allMarkets.length === 2) {
                      activeColor = index === 0 ? '#3B82F6' : '#F59E0B';
                   } 
                   // Fallback scheme for 3 options: Blue - Gray - Orange (if no specific Draw label caught above)
                   else if (allMarkets.length === 3) {
                      if (index === 0) activeColor = '#3B82F6';
                      else if (index === 1) activeColor = '#64748b';
                      else activeColor = '#F59E0B';
                   }
                }
                
                return (
                  <button
                    key={m.id}
                    onClick={() => onNavigate?.(m.id)}
                    className={`
                      relative flex flex-col items-center justify-center py-4 px-2 transition-all 
                      ${borderClass}
                      ${isActive ? 'bg-slate-700/30' : 'hover:bg-slate-800 text-slate-400 hover:text-slate-200'}
                    `}
                  >
                    <span className={`text-sm font-bold mb-0.5 ${isActive ? 'text-white' : 'text-slate-300'}`}>
                      {m.outcomeLabel || m.question}
                    </span>
                    <span 
                      className={`text-xs font-mono`}
                      style={{ color: isActive ? activeColor : undefined }}
                    >
                       <span className={isActive ? '' : 'text-slate-500'}>
                          {Math.round(m.probYes * 100)}%
                       </span>
                    </span>
                    
                    {/* Active Indicator Bar */}
                    {isActive && (
                      <div 
                        className="absolute bottom-0 left-0 right-0 h-0.5" 
                        style={{ backgroundColor: activeColor }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Main Form Content */}
      <div className="p-4 pt-5">
        
        {/* Outcome Headline */}
        <div className="mb-4 text-center">
             <span className="text-slate-400 text-xs font-bold uppercase tracking-wider block mb-1">Outcome</span>
             <div className="flex items-center justify-center gap-2">
               <h3 className="text-white text-lg font-bold leading-tight">
                 {headlineText}
               </h3>
               <button 
                 onClick={onOpenInfo}
                 className="text-slate-400 hover:text-white transition-colors"
                 title="Market Rules"
               >
                 <Info size={16} />
               </button>
             </div>
        </div>

        {/* Buy/Sell Tabs */}
        <div className="flex bg-slate-900 rounded-lg p-1 mb-5">
          <button 
            onClick={() => setMode('buy')}
            className={`flex-1 text-sm font-medium py-1.5 rounded-md transition-all ${mode === 'buy' ? 'bg-slate-700 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
          >
            Buy
          </button>
          <button 
            onClick={() => setMode('sell')}
            className={`flex-1 text-sm font-medium py-1.5 rounded-md transition-all ${mode === 'sell' ? 'bg-slate-700 text-white shadow' : 'text-slate-400 hover:text-slate-200'}`}
          >
            Sell
          </button>
        </div>

        {/* Outcome Selector (YES/NO) */}
        <div className="flex gap-3 mb-6">
          <button
            onClick={() => setOutcome(OutcomeType.YES)}
            className={`flex-1 flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all ${
              outcome === OutcomeType.YES 
                ? 'border-market-yes bg-market-yes/10 text-white' 
                : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
            }`}
          >
            <span className="text-lg font-bold">YES</span>
            <span className={`text-sm ${outcome === OutcomeType.YES ? 'text-market-yes' : ''}`}>
              ${market.probYes.toFixed(2)}
            </span>
          </button>

          <button
            onClick={() => setOutcome(OutcomeType.NO)}
            className={`flex-1 flex flex-col items-center justify-center p-3 rounded-xl border-2 transition-all ${
              outcome === OutcomeType.NO 
                ? 'border-market-no bg-market-no/10 text-white' 
                : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
            }`}
          >
            <span className="text-lg font-bold">NO</span>
            <span className={`text-sm ${outcome === OutcomeType.NO ? 'text-market-no' : ''}`}>
              ${market.probNo.toFixed(2)}
            </span>
          </button>
        </div>

        {/* Input */}
        <div className="mb-4">
          <div className="flex justify-between text-xs text-slate-400 mb-1.5">
            <span>Amount (MUSD)</span>
            <span className="flex items-center gap-1 cursor-pointer hover:text-bch-green">
              <Wallet size={10} /> Bal: 1,250 MUSD
            </span>
          </div>
          <div className="relative">
            <input 
              type="number" 
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full bg-slate-900 border border-slate-700 rounded-lg py-3 px-4 text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green"
            />
            <button className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-bch-green bg-bch-green/10 px-2 py-1 rounded hover:bg-bch-green/20">
              MAX
            </button>
          </div>
        </div>

        {/* Summary */}
        <div className="space-y-2 mb-6 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-400">Avg Price</span>
            <span className="text-white font-medium">${price.toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Est. Shares</span>
            <span className="text-white font-medium">{potentialReturn}</span>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-700">
            <span className="text-slate-400">Potential Return</span>
            <span className="text-bch-green font-medium">+{potentialProfit} MUSD ({roi}%)</span>
          </div>
        </div>

        {/* Action Button */}
        <div className="mt-auto">
          <Button 
            fullWidth 
            size="lg"
            variant={outcome === OutcomeType.YES ? 'yes' : 'no'}
            disabled={!amount}
          >
            {mode === 'buy' ? 'Buy' : 'Sell'} {outcome}
          </Button>
          <div className="flex items-center gap-1 justify-center mt-3 text-xs text-slate-500">
            <Info size={12} />
            <span>Fee: 0.0% (Introductory)</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TradeForm;
