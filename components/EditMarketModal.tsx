import React, { useState, useEffect } from 'react';
import { X, Save, Loader2, Pencil } from 'lucide-react';
import { StoredMarket, updateMarketMetadata } from '../src/services/coordinatorApi';
import { MARKET_CATEGORIES, type CategoryName } from '../src/constants/categories';

interface EditMarketModalProps {
  market: StoredMarket;
  onClose: () => void;
  onSaved: () => void;
}

const EditMarketModal: React.FC<EditMarketModalProps> = ({ market, onClose, onSaved }) => {
  const isGrouped = market.isPartOfGroup && market.groupName;

  const [question, setQuestion] = useState(market.question);
  const [groupName, setGroupName] = useState(market.groupName || '');
  const [category, setCategory] = useState(market.category || '');
  const [subcategory, setSubcategory] = useState(market.subcategory || '');
  const [description, setDescription] = useState(market.description || '');
  const [resolutionDate, setResolutionDate] = useState(
    market.resolutionDate ? new Date(market.resolutionDate).toISOString().slice(0, 16) : ''
  );
  const [resolutionCriteria, setResolutionCriteria] = useState(market.resolutionCriteria || '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const subcategories = category
    ? MARKET_CATEGORIES[category as CategoryName] || []
    : [];

  useEffect(() => {
    if (category !== (market.category || '')) {
      setSubcategory('');
    }
  }, [category]);

  const handleSave = async () => {
    setIsSaving(true);
    setError(null);

    try {
      const fields: Record<string, string | undefined> = {};

      if (question !== market.question) fields.question = question;
      if (isGrouped && groupName !== (market.groupName || '')) fields.groupName = groupName;
      if (category !== (market.category || '')) fields.category = category;
      if (subcategory !== (market.subcategory || '')) fields.subcategory = subcategory;
      if (description !== (market.description || '')) fields.description = description;
      if (resolutionCriteria !== (market.resolutionCriteria || '')) fields.resolutionCriteria = resolutionCriteria;

      const currentResDate = market.resolutionDate
        ? new Date(market.resolutionDate).toISOString().slice(0, 16)
        : '';
      if (resolutionDate !== currentResDate) {
        fields.resolutionDate = resolutionDate || undefined;
      }

      if (Object.keys(fields).length === 0) {
        onClose();
        return;
      }

      await updateMarketMetadata(market.id, fields);
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      <div className="relative bg-slate-800 border border-slate-700 rounded-2xl p-6 w-full max-w-lg animate-in fade-in zoom-in-95 duration-200">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-white"
        >
          <X size={20} />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 bg-blue-500/20 rounded-lg">
            <Pencil className="text-blue-400" size={20} />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">Edit Market</h2>
            <p className="text-sm text-slate-400 truncate max-w-[350px]">
              {isGrouped ? market.groupName : market.question}
            </p>
          </div>
        </div>

        <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
          {/* Question (binary) or Group Name (grouped) */}
          {isGrouped ? (
            <div>
              <label className="block text-sm text-slate-400 mb-2">Group Name</label>
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
            </div>
          ) : (
            <div>
              <label className="block text-sm text-slate-400 mb-2">Question</label>
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 resize-none"
                rows={2}
              />
            </div>
          )}

          {/* Category & Subcategory */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm text-slate-400 mb-2">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 appearance-none cursor-pointer"
              >
                <option value="">None</option>
                {Object.keys(MARKET_CATEGORIES).map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm text-slate-400 mb-2">Subcategory</label>
              <select
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
                disabled={!category}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 appearance-none cursor-pointer disabled:opacity-50"
              >
                <option value="">None</option>
                {subcategories.map((sub) => (
                  <option key={sub} value={sub}>{sub}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Resolution Date */}
          <div>
            <label className="block text-sm text-slate-400 mb-2">Resolution Date</label>
            <input
              type="datetime-local"
              value={resolutionDate}
              onChange={(e) => setResolutionDate(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-sm text-slate-400 mb-2">Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Additional context..."
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 resize-none"
              rows={2}
            />
          </div>

          {/* Resolution Criteria */}
          <div>
            <label className="block text-sm text-slate-400 mb-2">Resolution Criteria</label>
            <textarea
              value={resolutionCriteria}
              onChange={(e) => setResolutionCriteria(e.target.value)}
              placeholder="Clear rules for resolution..."
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 resize-none"
              rows={2}
            />
          </div>

          {error && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
              {error}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="pt-4 border-t border-slate-700 mt-4 flex gap-3">
          <button
            onClick={onClose}
            className="px-4 py-3 bg-slate-700 hover:bg-slate-600 rounded-lg text-white font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="flex-1 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded-lg text-white font-medium transition-colors flex items-center justify-center gap-2"
          >
            {isSaving ? (
              <><Loader2 className="animate-spin" size={18} /> Saving...</>
            ) : (
              <><Save size={18} /> Save Changes</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default EditMarketModal;
