
import React, { useState } from 'react';
import { X, CheckCircle, Rocket } from 'lucide-react';
import Button from './Button';

interface CategoryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const CategoryModal: React.FC<CategoryModalProps> = ({ isOpen, onClose }) => {
  const [voted, setVoted] = useState<string[]>([]);
  const [otherText, setOtherText] = useState('');
  
  if (!isOpen) return null;

  const toggleVote = (category: string) => {
    if (voted.includes(category)) {
      setVoted(voted.filter(c => c !== category));
    } else {
      setVoted([...voted, category]);
    }
  };

  const categories = [
    'Politics / Elections',
    'Crypto Prices',
    'Pop Culture',
    'Economics / Fed Rates',
    'Tech & Science',
    'Esports',
    'Other'
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200"
        onClick={onClose}
      />

      {/* Modal Content */}
      <div className="relative bg-market-card border border-slate-700 rounded-2xl w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
        
        {/* Header */}
        <div className="flex justify-between items-start p-6 border-b border-slate-700/50 bg-slate-800/30">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Rocket className="text-bch-green" size={20} />
              Why start with sports?
            </h2>
          </div>
          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-6">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-200 uppercase tracking-wide">The Strategy</h3>
            <p className="text-slate-300 text-sm leading-relaxed">
              We are building a fully decentralized, trustless platform. Sports events provide <strong>reliable, binary outcomes</strong> that are easily verified by automated oracles without human intervention.
            </p>
            <p className="text-slate-300 text-sm leading-relaxed">
              This allows us to perfect our on-chain settlement engine before tackling more complex, subjective categories like politics or news.
            </p>
          </div>

          {/* Voting Section */}
          <div className="bg-slate-900/50 rounded-xl p-5 border border-slate-800">
            <h3 className="text-sm font-semibold text-white mb-3">What should we add next?</h3>
            <p className="text-xs text-slate-400 mb-4">Vote for the categories you want to trade.</p>
            
            <div className="grid grid-cols-2 gap-3">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => toggleVote(cat)}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-all border ${
                    voted.includes(cat)
                      ? 'bg-bch-green/10 border-bch-green text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                  }`}
                >
                  {cat}
                  {voted.includes(cat) && <CheckCircle size={14} className="text-bch-green" />}
                </button>
              ))}
            </div>

            {/* Other Input Field */}
            {voted.includes('Other') && (
              <div className="mt-3 animate-in fade-in slide-in-from-top-1 duration-200">
                <input 
                  type="text" 
                  value={otherText}
                  onChange={(e) => setOtherText(e.target.value)}
                  placeholder="Tell us what category you want..." 
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-bch-green focus:ring-1 focus:ring-bch-green transition-all"
                  autoFocus
                />
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-slate-700/50 bg-slate-800/30 flex justify-end">
           <Button onClick={onClose} variant="primary" disabled={voted.length === 0}>
             Vote
           </Button>
        </div>
      </div>
    </div>
  );
};

export default CategoryModal;
