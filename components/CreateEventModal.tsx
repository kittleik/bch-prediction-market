/**
 * CreateEventModal Component
 * 
 * Form modal for creating a new multi-outcome prediction event.
 * Allows adding 2-10 outcomes dynamically.
 */

import React, { useState } from 'react';
import { X, Plus, Trash2, AlertCircle, Loader2 } from 'lucide-react';

interface CreateEventModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: CreateEventData) => Promise<void>;
}

export interface CreateEventData {
  name: string;
  description: string;
  outcomes: string[];
  minResolutionBlock: number;
  category?: string;
}

const CATEGORIES = [
  'Sports',
  'Politics',
  'Crypto',
  'Entertainment',
  'Science',
  'Economics',
  'Other',
];

const CreateEventModal: React.FC<CreateEventModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
}) => {
  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Sports');
  const [outcomes, setOutcomes] = useState<string[]>(['', '']);
  const [minResolutionBlock, setMinResolutionBlock] = useState(0);
  
  // UI state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Outcome management
  const addOutcome = () => {
    if (outcomes.length < 10) {
      setOutcomes([...outcomes, '']);
    }
  };
  
  const removeOutcome = (index: number) => {
    if (outcomes.length > 2) {
      setOutcomes(outcomes.filter((_, i) => i !== index));
    }
  };
  
  const updateOutcome = (index: number, value: string) => {
    const newOutcomes = [...outcomes];
    newOutcomes[index] = value;
    setOutcomes(newOutcomes);
  };
  
  // Validation
  const validateForm = (): string | null => {
    if (!name.trim()) {
      return 'Event name is required';
    }
    if (outcomes.filter(o => o.trim()).length < 2) {
      return 'At least 2 outcomes are required';
    }
    if (outcomes.some(o => !o.trim())) {
      return 'All outcome fields must be filled';
    }
    // Check for duplicates
    const uniqueOutcomes = new Set(outcomes.map(o => o.trim().toLowerCase()));
    if (uniqueOutcomes.size !== outcomes.length) {
      return 'Outcomes must be unique';
    }
    return null;
  };
  
  // Submit handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }
    
    setIsSubmitting(true);
    setError(null);
    
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim(),
        outcomes: outcomes.map(o => o.trim()),
        minResolutionBlock,
        category,
      });
      
      // Reset form on success
      setName('');
      setDescription('');
      setOutcomes(['', '']);
      setMinResolutionBlock(0);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to create event');
    } finally {
      setIsSubmitting(false);
    }
  };
  
  if (!isOpen) return null;
  
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      
      {/* Modal */}
      <div className="relative bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full max-w-lg mx-4 max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-700">
          <h2 className="text-lg font-semibold text-white">
            Create Multi-Outcome Event
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-700 transition-colors"
          >
            <X size={20} className="text-slate-400" />
          </button>
        </div>
        
        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Error message */}
          {error && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400">
              <AlertCircle size={16} />
              <span className="text-sm">{error}</span>
            </div>
          )}
          
          {/* Event Name */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">
              Event Name *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Team A vs Team B"
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-bch-green focus:border-transparent"
            />
          </div>
          
          {/* Description */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">
              Description
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional event description..."
              rows={2}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-bch-green focus:border-transparent resize-none"
            />
          </div>
          
          {/* Category */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-bch-green focus:border-transparent"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          
          {/* Outcomes */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-sm font-medium text-slate-300">
                Outcomes * ({outcomes.length}/10)
              </label>
              {outcomes.length < 10 && (
                <button
                  type="button"
                  onClick={addOutcome}
                  className="flex items-center gap-1 text-xs text-bch-green hover:text-emerald-300 transition-colors"
                >
                  <Plus size={14} />
                  Add Outcome
                </button>
              )}
            </div>
            
            <div className="space-y-2">
              {outcomes.map((outcome, index) => (
                <div key={index} className="flex items-center gap-2">
                  <span className="w-6 text-xs text-slate-500 text-right">
                    {index + 1}.
                  </span>
                  <input
                    type="text"
                    value={outcome}
                    onChange={(e) => updateOutcome(index, e.target.value)}
                    placeholder={`Outcome ${index + 1} (e.g., ${
                      index === 0 ? 'Home Win' : 
                      index === 1 ? 'Draw' : 
                      index === 2 ? 'Away Win' : 
                      `Option ${index + 1}`
                    })`}
                    className="flex-1 px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-bch-green focus:border-transparent text-sm"
                  />
                  {outcomes.length > 2 && (
                    <button
                      type="button"
                      onClick={() => removeOutcome(index)}
                      className="p-2 rounded-lg hover:bg-slate-700 transition-colors text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            
            <p className="mt-2 text-xs text-slate-500">
              Only one outcome can win. Probabilities should sum to ~100%.
            </p>
          </div>
          
          {/* Min Resolution Block (Advanced) */}
          <details className="group">
            <summary className="text-sm font-medium text-slate-400 cursor-pointer hover:text-slate-300 transition-colors">
              Advanced Options
            </summary>
            <div className="mt-3 pt-3 border-t border-slate-700">
              <label className="block text-sm font-medium text-slate-300 mb-1">
                Min Resolution Block
              </label>
              <input
                type="number"
                value={minResolutionBlock}
                onChange={(e) => setMinResolutionBlock(parseInt(e.target.value) || 0)}
                placeholder="0 (no restriction)"
                min={0}
                className="w-full px-3 py-2 bg-slate-800 border border-slate-600 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-bch-green focus:border-transparent"
              />
              <p className="mt-1 text-xs text-slate-500">
                Minimum block height before resolution is allowed. Leave 0 for no restriction.
              </p>
            </div>
          </details>
        </form>
        
        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-4 border-t border-slate-700">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-700 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="flex items-center gap-2 px-4 py-2 bg-bch-green hover:bg-emerald-500 rounded-lg text-slate-900 font-medium transition-colors disabled:opacity-50"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Creating...
              </>
            ) : (
              'Create Event'
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default CreateEventModal;
