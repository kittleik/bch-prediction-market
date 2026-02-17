import React, { useState, useEffect } from 'react';
import { useWallet } from '../src/wallet';
import {
  checkCoordinatorHealth,
  listMarkets,
  createMarket,
  createLinkedMarket,
  getCoordinatorInfo,
  getFeeWalletInfo,
  getMarketSupply,
  resolveMarket,
  type StoredMarket,
  type CoordinatorInfo,
  type FeeWalletInfo,
  type MarketSupply,
  type OutcomeInput,
} from '../src/services/coordinatorApi';
import {
  Beaker,
  Wallet,
  Plus,
  RefreshCw,
  Coins,
  FileText,
  AlertTriangle,
  Server,
  X,
  Loader2,
  TrendingUp,
  ChevronDown,
  ArrowRight,
  ArrowLeft,
  Trash2,
  Layers,
  ToggleLeft,
} from 'lucide-react';
import { MARKET_CATEGORIES, type CategoryName, hasCompetitions, getCompetitions } from '../src/constants/categories';
import PlaygroundMarketCard from '../components/PlaygroundMarketCard';
import PlaygroundGroupedMarketCard from '../components/PlaygroundGroupedMarketCard';
import EditMarketModal from '../components/EditMarketModal';
import SimulatorPanel from '../components/SimulatorPanel';
import { getMarketPrice, getMarketVolume, type MarketPrice, type MarketVolume } from '../src/services/orderBookApi';

export default function Playground() {
  const { isConnected, address, balance, isLoadingBalance, refreshBalance } = useWallet();

  // Coordinator state
  const [coordinatorOnline, setCoordinatorOnline] = useState(false);
  const [coordinatorInfo, setCoordinatorInfo] = useState<CoordinatorInfo | null>(null);
  const [feeWalletInfo, setFeeWalletInfo] = useState<FeeWalletInfo | null>(null);
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [marketSupplies, setMarketSupplies] = useState<Map<string, MarketSupply>>(new Map());
  const [marketPrices, setMarketPrices] = useState<Map<string, MarketPrice>>(new Map());
  const [marketVolumes, setMarketVolumes] = useState<Map<string, MarketVolume>>(new Map());
  const [isLoadingMarkets, setIsLoadingMarkets] = useState(false);
  
  // Create market modal - with prefilled defaults for testing
  const getDefaultResolutionDate = () => {
    const date = new Date();
    date.setDate(date.getDate() + 7); // 1 week from now
    return date.toISOString().slice(0, 16); // Format for datetime-local input
  };

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newMarketQuestion, setNewMarketQuestion] = useState('Will BCH reach $1000 by end of 2025?');
  const [newMarketCategory, setNewMarketCategory] = useState<string>('Crypto');
  const [newMarketSubcategory, setNewMarketSubcategory] = useState<string>('Bitcoin');
  const [newMarketDescription, setNewMarketDescription] = useState('This market resolves YES if Bitcoin Cash (BCH) trades at or above $1000 USD on any major exchange before December 31, 2025 23:59 UTC.');
  const [newMarketResolutionDate, setNewMarketResolutionDate] = useState(getDefaultResolutionDate());
  const [newMarketResolutionCriteria, setNewMarketResolutionCriteria] = useState('Resolves YES if BCH/USD price reaches $1000 on Coinbase, Binance, or Kraken. Price must be sustained for at least 1 minute. Resolves NO otherwise.');
  const [newMarketCompetition, setNewMarketCompetition] = useState<string>('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Two-step modal state
  const [createStep, setCreateStep] = useState<1 | 2>(1);
  const [marketType, setMarketType] = useState<'binary' | 'multi'>('binary');

  // Multi-outcome (linked market) state
  const [linkedMarketName, setLinkedMarketName] = useState('');
  const [linkedMarketDescription, setLinkedMarketDescription] = useState('');
  const [outcomes, setOutcomes] = useState<OutcomeInput[]>([
    { name: '', description: '', resolutionCriteria: '' },
    { name: '', description: '', resolutionCriteria: '' },
  ]);

  // Get subcategories for selected category
  const subcategories = newMarketCategory
    ? MARKET_CATEGORIES[newMarketCategory as CategoryName] || []
    : [];

  // Get competitions for selected subcategory (only for Sports)
  const showCompetitions = hasCompetitions(newMarketCategory, newMarketSubcategory);
  const competitions = showCompetitions ? getCompetitions(newMarketSubcategory) : [];

  // Outcome templates for multi-outcome markets
  const OUTCOME_TEMPLATES: Record<string, OutcomeInput[]> = {
    '3-Way Match': [
      { name: 'Home Win', description: '', resolutionCriteria: 'Resolves YES if the home team wins the match.' },
      { name: 'Draw', description: '', resolutionCriteria: 'Resolves YES if the match ends in a draw.' },
      { name: 'Away Win', description: '', resolutionCriteria: 'Resolves YES if the away team wins the match.' },
    ],
    'Tournament Winner': [
      { name: 'Team A', description: '', resolutionCriteria: '' },
      { name: 'Team B', description: '', resolutionCriteria: '' },
      { name: 'Other', description: '', resolutionCriteria: '' },
    ],
    'Over/Under': [
      { name: 'Over', description: '', resolutionCriteria: '' },
      { name: 'Under', description: '', resolutionCriteria: '' },
    ],
  };

  // Outcome management functions
  const handleAddOutcome = () => {
    setOutcomes([...outcomes, { name: '', description: '', resolutionCriteria: '' }]);
  };

  const handleRemoveOutcome = (index: number) => {
    if (outcomes.length <= 2) return; // Minimum 2 outcomes
    setOutcomes(outcomes.filter((_, i) => i !== index));
  };

  const handleUpdateOutcome = (index: number, field: 'name' | 'description' | 'resolutionCriteria', value: string) => {
    const updated = [...outcomes];
    updated[index] = { ...updated[index], [field]: value };
    setOutcomes(updated);
  };

  const applyTemplate = (templateName: string) => {
    const template = OUTCOME_TEMPLATES[templateName];
    if (template) {
      setOutcomes(template.map(o => ({ ...o }))); // Deep copy
    }
  };

  // Reset modal state
  const resetModal = () => {
    setCreateStep(1);
    setMarketType('binary');
    setCreateError(null);
    // Binary market defaults
    setNewMarketQuestion('Will BCH reach $1000 by end of 2025?');
    setNewMarketCategory('Crypto');
    setNewMarketSubcategory('Bitcoin');
    setNewMarketCompetition('');
    setNewMarketDescription('This market resolves YES if Bitcoin Cash (BCH) trades at or above $1000 USD on any major exchange before December 31, 2025 23:59 UTC.');
    setNewMarketResolutionDate(getDefaultResolutionDate());
    setNewMarketResolutionCriteria('Resolves YES if BCH/USD price reaches $1000 on Coinbase, Binance, or Kraken. Price must be sustained for at least 1 minute. Resolves NO otherwise.');
    // Multi-outcome defaults
    setLinkedMarketName('');
    setLinkedMarketDescription('');
    setOutcomes([{ name: '', description: '', resolutionCriteria: '' }, { name: '', description: '', resolutionCriteria: '' }]);
  };

  // Open modal with specific type (for quick-create buttons)
  const openCreateModal = (type: 'binary' | 'multi', skipStep1 = false) => {
    resetModal();
    setMarketType(type);
    if (skipStep1) {
      setCreateStep(2);
    }
    setShowCreateModal(true);
  };

  // Resolve state (per-market)
  const [resolvingMarket, setResolvingMarket] = useState<string | null>(null);
  const [resolveOutcome, setResolveOutcome] = useState<Map<string, 0 | 1>>(new Map());
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Market filter
  const [marketFilter, setMarketFilter] = useState<'active' | 'resolved'>('active');

  // Edit modal state
  const [editingMarket, setEditingMarket] = useState<StoredMarket | null>(null);

  // Check coordinator on mount
  useEffect(() => {
    checkCoordinator();
  }, []);

  const checkCoordinator = async () => {
    const online = await checkCoordinatorHealth();
    setCoordinatorOnline(online);
    
    if (online) {
      try {
        const [info, feeInfo] = await Promise.all([
          getCoordinatorInfo(),
          getFeeWalletInfo().catch(() => null),
        ]);
        setCoordinatorInfo(info);
        setFeeWalletInfo(feeInfo);
        await loadMarkets();
      } catch (e) {
        console.error('Failed to get coordinator info:', e);
      }
    }
  };

  const loadMarkets = async () => {
    setIsLoadingMarkets(true);
    try {
      const data = await listMarkets();
      setMarkets(data);

      // Load supplies, prices, and volumes for each market in parallel
      const supplies = new Map<string, MarketSupply>();
      const prices = new Map<string, MarketPrice>();
      const volumes = new Map<string, MarketVolume>();

      await Promise.all(
        data.map(async (market) => {
          // Fetch supply
          try {
            const supply = await getMarketSupply(market.id);
            supplies.set(market.id, supply);
          } catch (e) {
            console.error(`Failed to get supply for ${market.id}:`, e);
          }

          // Fetch price from orderbook
          try {
            const price = await getMarketPrice(market.id);
            prices.set(market.id, price);
          } catch (e) {
            // Market may not be registered with orderbook yet
            console.debug(`No price data for ${market.id}`);
          }

          // Fetch volume from orderbook
          try {
            const volume = await getMarketVolume(market.id);
            volumes.set(market.id, volume);
          } catch (e) {
            console.debug(`No volume data for ${market.id}`);
          }
        })
      );

      setMarketSupplies(supplies);
      setMarketPrices(prices);
      setMarketVolumes(volumes);
    } catch (e) {
      console.error('Failed to load markets:', e);
    } finally {
      setIsLoadingMarkets(false);
    }
  };

  const handleCreateMarket = async () => {
    if (!newMarketQuestion.trim()) return;

    setIsCreating(true);
    setCreateError(null);

    try {
      const result = await createMarket({
        question: newMarketQuestion,
        category: newMarketCategory || undefined,
        subcategory: newMarketSubcategory || undefined,
        competition: newMarketCompetition || undefined,
        description: newMarketDescription || undefined,
        resolutionDate: newMarketResolutionDate || undefined,
        resolutionCriteria: newMarketResolutionCriteria || undefined,
      });
      console.log('Market created:', result);

      // Refresh markets list
      await loadMarkets();

      // Close modal and reset
      setShowCreateModal(false);
      resetModal();

    } catch (err: any) {
      console.error('Create market failed:', err);
      setCreateError(err.message || 'Failed to create market');
    } finally {
      setIsCreating(false);
    }
  };

  const handleCreateLinkedMarket = async () => {
    // Validate
    if (!linkedMarketName.trim()) {
      setCreateError('Market name is required');
      return;
    }
    const validOutcomes = outcomes.filter(o => o.name.trim());
    if (validOutcomes.length < 2) {
      setCreateError('At least 2 outcomes are required');
      return;
    }

    setIsCreating(true);
    setCreateError(null);

    try {
      const result = await createLinkedMarket({
        name: linkedMarketName,
        description: linkedMarketDescription || undefined,
        outcomes: validOutcomes,
        category: newMarketCategory || undefined,
        subcategory: newMarketSubcategory || undefined,
        competition: newMarketCompetition || undefined,
        resolutionDate: newMarketResolutionDate || undefined,
        resolutionCriteria: newMarketResolutionCriteria || undefined,
        autoActivate: true,  // Instantly activate all markets
      });
      console.log('Linked market created:', result);

      // Refresh markets list
      await loadMarkets();

      // Close modal and reset
      setShowCreateModal(false);
      resetModal();

    } catch (err: any) {
      console.error('Create linked market failed:', err);
      setCreateError(err.message || 'Failed to create linked market');
    } finally {
      setIsCreating(false);
    }
  };

  const handleResolveMarket = async (marketId: string, outcome?: 0 | 1) => {
    // Use passed outcome or fall back to state
    const finalOutcome = outcome ?? resolveOutcome.get(marketId);
    if (finalOutcome === undefined) {
      setResolveError('Please select an outcome');
      return;
    }

    setResolvingMarket(marketId);
    setResolveError(null);

    try {
      const result = await resolveMarket(marketId, { outcome: finalOutcome });
      console.log('Resolve result:', result);

      // Refresh markets list
      await loadMarkets();
    } catch (err: any) {
      console.error('Resolve failed:', err);
      setResolveError(err.message || 'Failed to resolve market');
    } finally {
      setResolvingMarket(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-3 bg-gradient-to-br from-purple-500/20 to-pink-500/20 rounded-xl">
            <Beaker className="text-purple-400" size={28} />
          </div>
          <div>
            <h1 className="text-3xl font-bold text-white">Playground</h1>
            <p className="text-slate-400">Test and debug the prediction market</p>
          </div>
        </div>
      </div>

      {/* Status Grid */}
      <div className="grid md:grid-cols-2 gap-4 mb-6">
        {/* Wallet Status */}
        <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Wallet className="text-bch-green" size={18} />
              <span className="font-medium text-white">Wallet</span>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-xs ${
              isConnected 
                ? 'bg-green-500/20 text-green-400' 
                : 'bg-red-500/20 text-red-400'
            }`}>
              {isConnected ? 'Connected' : 'Disconnected'}
            </span>
          </div>
          
          {isConnected && address ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Address</span>
                <code className="text-slate-300 text-xs">{address.slice(0, 18)}...</code>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Balance</span>
                <div className="flex items-center gap-1">
                  <span className="text-white font-mono">
                    {isLoadingBalance ? '...' : balance ? `${Number(balance.satoshis).toLocaleString()} sats` : '—'}
                  </span>
                  <button onClick={refreshBalance} disabled={isLoadingBalance} className="text-slate-400 hover:text-white">
                    <RefreshCw size={10} className={isLoadingBalance ? 'animate-spin' : ''} />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-slate-500 text-sm">Connect wallet in navbar</p>
          )}
        </div>

        {/* Coordinator Status */}
        <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Server className="text-purple-400" size={18} />
              <span className="font-medium text-white">Coordinator</span>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-xs ${
              coordinatorOnline 
                ? 'bg-green-500/20 text-green-400' 
                : 'bg-red-500/20 text-red-400'
            }`}>
              {coordinatorOnline ? 'Online' : 'Offline'}
            </span>
          </div>
          
          {coordinatorOnline && coordinatorInfo ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Address</span>
                <code className="text-slate-300 text-xs">{coordinatorInfo.address.slice(0, 18)}...</code>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Balance</span>
                <span className="text-white font-mono">
                  {coordinatorInfo.balance ? `${Number(coordinatorInfo.balance.satoshis).toLocaleString()} sats` : '—'}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-slate-500 text-sm">Start with: <code className="text-amber-400">npm run coordinator</code></p>
          )}
        </div>
      </div>

      {/* Info Cards */}
      <div className="grid md:grid-cols-2 gap-4 mb-6">
        {/* Fee Wallet */}
        <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Coins className="text-bch-green" size={18} />
              <span className="font-medium text-white">Fee Wallet</span>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-xs ${
              feeWalletInfo
                ? 'bg-green-500/20 text-green-400'
                : 'bg-slate-500/20 text-slate-400'
            }`}>
              {feeWalletInfo ? 'Loaded' : 'N/A'}
            </span>
          </div>

          {feeWalletInfo ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Address</span>
                <code className="text-slate-300 text-xs">{feeWalletInfo.address.slice(0, 18)}...</code>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Balance</span>
                <span className="text-white font-mono">
                  {feeWalletInfo.balance
                    ? `${Number(feeWalletInfo.balance.satoshis).toLocaleString()} sats`
                    : feeWalletInfo.balanceError
                    ? '—'
                    : '—'}
                </span>
              </div>
            </div>
          ) : (
            <p className="text-slate-500 text-sm">Start coordinator to see fee wallet</p>
          )}
        </div>

        <div className="bg-gradient-to-br from-amber-500/10 to-orange-500/10 border border-amber-500/20 rounded-xl p-4">
          <h3 className="text-white font-semibold mb-2 flex items-center gap-2 text-sm">
            <AlertTriangle size={16} className="text-amber-400" />
            Notes
          </h3>
          <ul className="text-xs text-slate-300 space-y-1">
            <li>• Testnet only (<span className="text-amber-400">chipnet</span>)</li>
            <li>• Coordinator creates markets</li>
            <li>• Users trade via WalletConnect</li>
          </ul>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-4 gap-3 mb-6">
        <button
          onClick={() => openCreateModal('binary', true)}
          disabled={!coordinatorOnline}
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-purple-500/50 transition-all disabled:opacity-50"
        >
          <ToggleLeft className="text-purple-400" size={22} />
          <span className="text-xs text-slate-300">+ Binary</span>
        </button>

        <button
          onClick={() => openCreateModal('multi', true)}
          disabled={!coordinatorOnline}
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-blue-500/50 transition-all disabled:opacity-50"
        >
          <Layers className="text-blue-400" size={22} />
          <span className="text-xs text-slate-300">+ Multi</span>
        </button>

        <button
          onClick={loadMarkets}
          disabled={!coordinatorOnline || isLoadingMarkets}
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-green-500/50 transition-all disabled:opacity-50"
        >
          <RefreshCw className={`text-green-400 ${isLoadingMarkets ? 'animate-spin' : ''}`} size={22} />
          <span className="text-xs text-slate-300">Refresh</span>
        </button>

        <a
          href="https://tbch.googol.cash/"
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-amber-500/50 transition-all"
        >
          <Coins className="text-amber-400" size={22} />
          <span className="text-xs text-slate-300">Get tBCH</span>
        </a>
      </div>

      {/* Trading Simulator */}
      <SimulatorPanel />

      {/* Markets Section */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="text-bch-green" size={18} />
            <span className="font-medium text-white">Markets ({markets.filter((m) => m.status !== 'pending').length})</span>
          </div>
          <div className="flex items-center gap-2">
            {!coordinatorOnline ? (
              <span className="text-xs text-slate-500">Start coordinator to see markets</span>
            ) : (
              <div className="flex bg-slate-800 rounded-lg p-0.5">
                <button
                  onClick={() => setMarketFilter('active')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    marketFilter === 'active'
                      ? 'bg-blue-500/20 text-blue-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Active
                </button>
                <button
                  onClick={() => setMarketFilter('resolved')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    marketFilter === 'resolved'
                      ? 'bg-purple-500/20 text-purple-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Resolved
                </button>
              </div>
            )}
          </div>
        </div>

        {(() => {
          const filteredMarkets = markets
            .filter((m) => m.status === marketFilter)
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

          // Group markets by groupId (linked markets share the same groupId)
          const groupedMarkets = filteredMarkets.reduce((acc, market) => {
            const key = market.groupId || market.id; // Use groupId or fallback to individual id
            if (!acc[key]) {
              acc[key] = [];
            }
            acc[key].push(market);
            return acc;
          }, {} as Record<string, StoredMarket[]>);

          const groupEntries = Object.entries(groupedMarkets);

          return groupEntries.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {groupEntries.map(([groupKey, groupMarkets]) => {
                if (groupMarkets.length === 1) {
                  // Single market - use existing PlaygroundMarketCard
                  const market = groupMarkets[0];
                  const priceData = marketPrices.get(market.id);
                  const volumeData = marketVolumes.get(market.id);
                  return (
                    <PlaygroundMarketCard
                      key={market.id}
                      market={market}
                      yesPrice={priceData?.yesPrice ?? null}
                      noPrice={priceData?.noPrice ?? null}
                      volume={volumeData?.totalVolume ?? 0}
                      onResolve={handleResolveMarket}
                      isResolving={resolvingMarket === market.id}
                      onEdit={setEditingMarket}
                    />
                  );
                } else {
                  // Grouped markets - use PlaygroundGroupedMarketCard
                  return (
                    <PlaygroundGroupedMarketCard
                      key={groupKey}
                      markets={groupMarkets}
                      priceData={marketPrices}
                      volumeData={marketVolumes}
                      onResolve={handleResolveMarket}
                      isResolving={resolvingMarket !== null}
                      onEdit={setEditingMarket}
                    />
                  );
                }
              })}
            </div>
          ) : (
            <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-8 text-center text-slate-500">
              <FileText size={32} className="mx-auto mb-2 opacity-50" />
              <p className="text-sm">
                {marketFilter === 'active' ? 'No active markets' : 'No resolved markets'}
              </p>
              {coordinatorOnline && marketFilter === 'active' && (
                <button
                  onClick={() => setShowCreateModal(true)}
                  className="mt-2 text-purple-400 hover:text-purple-300 text-sm"
                >
                  Create the first market →
                </button>
              )}
            </div>
          );
        })()}
      </div>

      {/* Create Market Modal - Two Step Wizard */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => { setShowCreateModal(false); resetModal(); }} />

          <div className="relative bg-slate-800 border border-slate-700 rounded-2xl p-6 w-full max-w-lg animate-in fade-in zoom-in-95 duration-200">
            <button
              onClick={() => { setShowCreateModal(false); resetModal(); }}
              className="absolute top-4 right-4 text-slate-400 hover:text-white"
            >
              <X size={20} />
            </button>

            {/* Step 1: Choose Market Type */}
            {createStep === 1 && (
              <>
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-purple-500/20 rounded-lg">
                    <Plus className="text-purple-400" size={20} />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-white">Create Market</h2>
                    <p className="text-sm text-slate-400">Step 1: Choose market type</p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 mb-6">
                  {/* Binary Market Card */}
                  <button
                    onClick={() => setMarketType('binary')}
                    className={`p-4 rounded-xl border-2 transition-all text-left ${
                      marketType === 'binary'
                        ? 'border-purple-500 bg-purple-500/10'
                        : 'border-slate-700 bg-slate-800/50 hover:border-slate-600'
                    }`}
                  >
                    <ToggleLeft className={`mb-2 ${marketType === 'binary' ? 'text-purple-400' : 'text-slate-400'}`} size={28} />
                    <h3 className="font-semibold text-white mb-1">Binary Market</h3>
                    <p className="text-xs text-slate-400">Simple YES/NO question</p>
                    <p className="text-xs text-slate-500 mt-2">e.g., "Will BCH reach $1000?"</p>
                  </button>

                  {/* Multi-Outcome Card */}
                  <button
                    onClick={() => setMarketType('multi')}
                    className={`p-4 rounded-xl border-2 transition-all text-left ${
                      marketType === 'multi'
                        ? 'border-blue-500 bg-blue-500/10'
                        : 'border-slate-700 bg-slate-800/50 hover:border-slate-600'
                    }`}
                  >
                    <Layers className={`mb-2 ${marketType === 'multi' ? 'text-blue-400' : 'text-slate-400'}`} size={28} />
                    <h3 className="font-semibold text-white mb-1">Multi-Outcome</h3>
                    <p className="text-xs text-slate-400">Multiple possible outcomes</p>
                    <p className="text-xs text-slate-500 mt-2">e.g., Match winner (Home/Draw/Away)</p>
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-700">
                  <button
                    onClick={() => setCreateStep(2)}
                    className="w-full py-3 bg-purple-600 hover:bg-purple-500 rounded-lg text-white font-medium transition-colors flex items-center justify-center gap-2"
                  >
                    Next <ArrowRight size={18} />
                  </button>
                </div>
              </>
            )}

            {/* Step 2A: Binary Market Form */}
            {createStep === 2 && marketType === 'binary' && (
              <>
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-purple-500/20 rounded-lg">
                    <ToggleLeft className="text-purple-400" size={20} />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-white">Binary Market</h2>
                    <p className="text-sm text-slate-400">Step 2: Enter details</p>
                  </div>
                </div>

                <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
                  {/* Question */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Question *</label>
                    <textarea
                      value={newMarketQuestion}
                      onChange={(e) => setNewMarketQuestion(e.target.value)}
                      placeholder="Will BCH reach $1000 by end of 2025?"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 resize-none"
                      rows={2}
                    />
                  </div>

                  {/* Category & Subcategory Row */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm text-slate-400 mb-2">Category</label>
                      <div className="relative">
                        <select
                          value={newMarketCategory}
                          onChange={(e) => {
                            setNewMarketCategory(e.target.value);
                            setNewMarketSubcategory('');
                            setNewMarketCompetition('');
                          }}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-purple-500/50 appearance-none cursor-pointer"
                        >
                          <option value="">Select...</option>
                          {Object.keys(MARKET_CATEGORIES).map((cat) => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>
                        <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm text-slate-400 mb-2">Subcategory</label>
                      <div className="relative">
                        <select
                          value={newMarketSubcategory}
                          onChange={(e) => {
                            setNewMarketSubcategory(e.target.value);
                            setNewMarketCompetition('');
                          }}
                          disabled={!newMarketCategory}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-purple-500/50 appearance-none cursor-pointer disabled:opacity-50"
                        >
                          <option value="">Select...</option>
                          {subcategories.map((sub) => (
                            <option key={sub} value={sub}>{sub}</option>
                          ))}
                        </select>
                        <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                  </div>

                  {/* Competition (Sports only) */}
                  {showCompetitions && (
                    <div>
                      <label className="block text-sm text-slate-400 mb-2">Competition</label>
                      <div className="relative">
                        <select
                          value={newMarketCompetition}
                          onChange={(e) => setNewMarketCompetition(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-purple-500/50 appearance-none cursor-pointer"
                        >
                          <option value="">Select competition...</option>
                          {competitions.map((comp) => (
                            <option key={comp.key} value={comp.key}>{comp.name}</option>
                          ))}
                        </select>
                        <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                  )}

                  {/* Resolution Date */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Resolution Date</label>
                    <input
                      type="datetime-local"
                      value={newMarketResolutionDate}
                      onChange={(e) => setNewMarketResolutionDate(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                    />
                  </div>

                  {/* Description */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Description</label>
                    <textarea
                      value={newMarketDescription}
                      onChange={(e) => setNewMarketDescription(e.target.value)}
                      placeholder="Additional context..."
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 resize-none"
                      rows={2}
                    />
                  </div>

                  {/* Resolution Criteria */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Resolution Criteria</label>
                    <textarea
                      value={newMarketResolutionCriteria}
                      onChange={(e) => setNewMarketResolutionCriteria(e.target.value)}
                      placeholder="Clear rules for resolution..."
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 resize-none"
                      rows={2}
                    />
                  </div>

                  {createError && (
                    <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                      {createError}
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-700 mt-4 flex gap-3">
                  <button
                    onClick={() => setCreateStep(1)}
                    className="px-4 py-3 bg-slate-700 hover:bg-slate-600 rounded-lg text-white font-medium transition-colors flex items-center gap-2"
                  >
                    <ArrowLeft size={18} /> Back
                  </button>
                  <button
                    onClick={handleCreateMarket}
                    disabled={isCreating || !newMarketQuestion.trim()}
                    className="flex-1 py-3 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded-lg text-white font-medium transition-colors flex items-center justify-center gap-2"
                  >
                    {isCreating ? (
                      <><Loader2 className="animate-spin" size={18} /> Creating...</>
                    ) : (
                      <><Plus size={18} /> Create Market</>
                    )}
                  </button>
                </div>
              </>
            )}

            {/* Step 2B: Multi-Outcome Form */}
            {createStep === 2 && marketType === 'multi' && (
              <>
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-blue-500/20 rounded-lg">
                    <Layers className="text-blue-400" size={20} />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-white">Multi-Outcome Market</h2>
                    <p className="text-sm text-slate-400">Step 2: Define outcomes</p>
                  </div>
                </div>

                <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
                  {/* Market Name */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Market Name *</label>
                    <input
                      type="text"
                      value={linkedMarketName}
                      onChange={(e) => setLinkedMarketName(e.target.value)}
                      placeholder="e.g., Man Utd vs Liverpool"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                  </div>

                  {/* Group Description */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Description</label>
                    <textarea
                      value={linkedMarketDescription}
                      onChange={(e) => setLinkedMarketDescription(e.target.value)}
                      placeholder="Match context..."
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 resize-none"
                      rows={2}
                    />
                  </div>

                  {/* Templates */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Templates</label>
                    <div className="flex flex-wrap gap-2">
                      {Object.keys(OUTCOME_TEMPLATES).map((name) => (
                        <button
                          key={name}
                          onClick={() => applyTemplate(name)}
                          className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs text-white transition-colors"
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Outcomes */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-sm text-slate-400">Outcomes ({outcomes.length})</label>
                      <button
                        onClick={handleAddOutcome}
                        className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1"
                      >
                        <Plus size={14} /> Add Outcome
                      </button>
                    </div>
                    <div className="space-y-3">
                      {outcomes.map((outcome, i) => (
                        <div key={i} className="bg-slate-900/50 border border-slate-700 rounded-lg p-3">
                          <div className="flex items-center gap-2 mb-2">
                            <span className="text-xs text-slate-500 w-5">{i + 1}.</span>
                            <input
                              type="text"
                              value={outcome.name}
                              onChange={(e) => handleUpdateOutcome(i, 'name', e.target.value)}
                              placeholder="Outcome name"
                              className="flex-1 bg-slate-800 border border-slate-600 rounded px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500/50"
                            />
                            {outcomes.length > 2 && (
                              <button
                                onClick={() => handleRemoveOutcome(i)}
                                className="text-red-400 hover:text-red-300 p-1"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            value={outcome.description || ''}
                            onChange={(e) => handleUpdateOutcome(i, 'description', e.target.value)}
                            placeholder="Optional description..."
                            className="w-full bg-slate-800/50 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-300 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500/50 mb-2"
                          />
                          <textarea
                            value={outcome.resolutionCriteria || ''}
                            onChange={(e) => handleUpdateOutcome(i, 'resolutionCriteria', e.target.value)}
                            placeholder="Resolution criteria (e.g., Resolves YES if...)"
                            className="w-full bg-slate-800/50 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-300 placeholder-slate-600 focus:outline-none focus:ring-1 focus:ring-blue-500/50 resize-none"
                            rows={2}
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Category & Subcategory */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm text-slate-400 mb-2">Category</label>
                      <div className="relative">
                        <select
                          value={newMarketCategory}
                          onChange={(e) => {
                            setNewMarketCategory(e.target.value);
                            setNewMarketSubcategory('');
                            setNewMarketCompetition('');
                          }}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 appearance-none cursor-pointer"
                        >
                          <option value="">Select...</option>
                          {Object.keys(MARKET_CATEGORIES).map((cat) => (
                            <option key={cat} value={cat}>{cat}</option>
                          ))}
                        </select>
                        <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm text-slate-400 mb-2">Subcategory</label>
                      <div className="relative">
                        <select
                          value={newMarketSubcategory}
                          onChange={(e) => {
                            setNewMarketSubcategory(e.target.value);
                            setNewMarketCompetition('');
                          }}
                          disabled={!newMarketCategory}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 appearance-none cursor-pointer disabled:opacity-50"
                        >
                          <option value="">Select...</option>
                          {subcategories.map((sub) => (
                            <option key={sub} value={sub}>{sub}</option>
                          ))}
                        </select>
                        <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                  </div>

                  {/* Competition (Sports only) */}
                  {showCompetitions && (
                    <div>
                      <label className="block text-sm text-slate-400 mb-2">Competition</label>
                      <div className="relative">
                        <select
                          value={newMarketCompetition}
                          onChange={(e) => setNewMarketCompetition(e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 appearance-none cursor-pointer"
                        >
                          <option value="">Select competition...</option>
                          {competitions.map((comp) => (
                            <option key={comp.key} value={comp.key}>{comp.name}</option>
                          ))}
                        </select>
                        <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                      </div>
                    </div>
                  )}

                  {/* Resolution Date */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Resolution Date</label>
                    <input
                      type="datetime-local"
                      value={newMarketResolutionDate}
                      onChange={(e) => setNewMarketResolutionDate(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                  </div>

                  {/* Resolution Criteria */}
                  <div>
                    <label className="block text-sm text-slate-400 mb-2">Resolution Criteria</label>
                    <textarea
                      value={newMarketResolutionCriteria}
                      onChange={(e) => setNewMarketResolutionCriteria(e.target.value)}
                      placeholder="How will the winner be determined?"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 resize-none"
                      rows={2}
                    />
                  </div>

                  {createError && (
                    <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                      {createError}
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-700 mt-4 flex gap-3">
                  <button
                    onClick={() => setCreateStep(1)}
                    className="px-4 py-3 bg-slate-700 hover:bg-slate-600 rounded-lg text-white font-medium transition-colors flex items-center gap-2"
                  >
                    <ArrowLeft size={18} /> Back
                  </button>
                  <button
                    onClick={handleCreateLinkedMarket}
                    disabled={isCreating || !linkedMarketName.trim() || outcomes.filter(o => o.name.trim()).length < 2}
                    className="flex-1 py-3 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded-lg text-white font-medium transition-colors flex items-center justify-center gap-2"
                  >
                    {isCreating ? (
                      <><Loader2 className="animate-spin" size={18} /> Creating...</>
                    ) : (
                      <><Layers size={18} /> Create {outcomes.filter(o => o.name.trim()).length} Markets</>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Edit Market Metadata Modal */}
      {editingMarket && (
        <EditMarketModal
          market={editingMarket}
          onClose={() => setEditingMarket(null)}
          onSaved={loadMarkets}
        />
      )}

    </div>
  );
}
