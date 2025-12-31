import React, { useState, useEffect } from 'react';
import { useWallet } from '../src/wallet';
import {
  checkCoordinatorHealth,
  listMarkets,
  createMarket,
  getCoordinatorInfo,
  getMarketSupply,
  resolveMarket,
  type StoredMarket,
  type CoordinatorInfo,
  type MarketSupply,
} from '../src/services/coordinatorApi';
import {
  Beaker,
  Wallet,
  Plus,
  RefreshCw,
  CheckCircle,
  XCircle,
  Coins,
  FileText,
  Zap,
  AlertTriangle,
  Server,
  X,
  Loader2,
  TrendingUp,
} from 'lucide-react';
import PlaygroundMarketCard from '../components/PlaygroundMarketCard';
import { getMarketPrice, getMarketVolume, type MarketPrice, type MarketVolume } from '../src/services/orderbookApi';

type TestResult = {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'success' | 'error';
  message?: string;
  txid?: string;
};

export default function Playground() {
  const { isConnected, address, balance, isLoadingBalance, refreshBalance } = useWallet();
  const [testResults, setTestResults] = useState<TestResult[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  
  // Coordinator state
  const [coordinatorOnline, setCoordinatorOnline] = useState(false);
  const [coordinatorInfo, setCoordinatorInfo] = useState<CoordinatorInfo | null>(null);
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [marketSupplies, setMarketSupplies] = useState<Map<string, MarketSupply>>(new Map());
  const [marketPrices, setMarketPrices] = useState<Map<string, MarketPrice>>(new Map());
  const [marketVolumes, setMarketVolumes] = useState<Map<string, MarketVolume>>(new Map());
  const [isLoadingMarkets, setIsLoadingMarkets] = useState(false);
  
  // Create market modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newMarketQuestion, setNewMarketQuestion] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Resolve state (per-market)
  const [resolvingMarket, setResolvingMarket] = useState<string | null>(null);
  const [resolveOutcome, setResolveOutcome] = useState<Map<string, 0 | 1>>(new Map());
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Market filter
  const [marketFilter, setMarketFilter] = useState<'active' | 'resolved'>('active');

  // Check coordinator on mount
  useEffect(() => {
    checkCoordinator();
  }, []);

  const checkCoordinator = async () => {
    const online = await checkCoordinatorHealth();
    setCoordinatorOnline(online);
    
    if (online) {
      try {
        const info = await getCoordinatorInfo();
        setCoordinatorInfo(info);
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
      const result = await createMarket({ question: newMarketQuestion });
      console.log('Market created:', result);
      
      // Refresh markets list
      await loadMarkets();
      
      // Close modal and reset
      setShowCreateModal(false);
      setNewMarketQuestion('');
      
    } catch (err: any) {
      console.error('Create market failed:', err);
      setCreateError(err.message || 'Failed to create market');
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

  // Tests
  const testWalletConnection = async () => {
    const testId = 'wallet-connection';
    updateTest(testId, 'Wallet Connection', 'running');
    await sleep(500);
    
    if (isConnected && address) {
      updateTest(testId, 'Wallet Connection', 'success', `Connected: ${address.slice(0, 20)}...`);
    } else {
      updateTest(testId, 'Wallet Connection', 'error', 'Not connected');
    }
  };

  const testBalance = async () => {
    const testId = 'balance-check';
    updateTest(testId, 'Balance Check', 'running');
    
    try {
      await refreshBalance();
      await sleep(500);
      
      if (balance && balance.satoshis > 0n) {
        const sats = Number(balance.satoshis);
        updateTest(testId, 'Balance Check', 'success', `${sats.toLocaleString()} sats`);
      } else if (balance) {
        updateTest(testId, 'Balance Check', 'success', '0 sats');
      } else {
        updateTest(testId, 'Balance Check', 'error', 'Balance not available');
      }
    } catch (err: any) {
      updateTest(testId, 'Balance Check', 'error', err.message);
    }
  };

  const testCoordinatorServer = async () => {
    const testId = 'coordinator-server';
    updateTest(testId, 'Coordinator API', 'running');
    
    const online = await checkCoordinatorHealth();
    if (online) {
      updateTest(testId, 'Coordinator API', 'success', 'Running on port 3002');
    } else {
      updateTest(testId, 'Coordinator API', 'error', 'Not running. Start with: npm run coordinator');
    }
  };

  const testOrderBookServer = async () => {
    const testId = 'orderbook-server';
    updateTest(testId, 'Order Book Server', 'running');
    
    try {
      const response = await fetch('http://localhost:3000/markets');
      if (response.ok) {
        const data = await response.json();
        updateTest(testId, 'Order Book Server', 'success', `${data.length || 0} markets`);
      } else {
        updateTest(testId, 'Order Book Server', 'error', `HTTP ${response.status}`);
      }
    } catch (e) {
      updateTest(testId, 'Order Book Server', 'error', 'Not running. Start with: npm run orderbook');
    }
  };

  const testElectrumConnection = async () => {
    const testId = 'electrum-connection';
    updateTest(testId, 'Electrum (Chipnet)', 'running');
    
    try {
      const { getBlockHeight } = await import('../src/wallet/electrum');
      const blockHeight = await getBlockHeight();
      updateTest(testId, 'Electrum (Chipnet)', 'success', `Block ${blockHeight.toLocaleString()}`);
    } catch (e: any) {
      updateTest(testId, 'Electrum (Chipnet)', 'error', e.message);
    }
  };

  const updateTest = (id: string, name: string, status: TestResult['status'], message?: string, txid?: string) => {
    setTestResults(prev => {
      const existing = prev.findIndex(t => t.id === id);
      const newResult = { id, name, status, message, txid };
      if (existing >= 0) {
        const updated = [...prev];
        updated[existing] = newResult;
        return updated;
      }
      return [...prev, newResult];
    });
  };

  const runAllTests = async () => {
    setIsRunning(true);
    setTestResults([]);
    
    await testWalletConnection();
    await testElectrumConnection();
    await testBalance();
    await testCoordinatorServer();
    await testOrderBookServer();
    
    setIsRunning(false);
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

      {/* Quick Actions */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <button 
          onClick={runAllTests}
          disabled={isRunning}
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-bch-green/50 transition-all disabled:opacity-50"
        >
          <RefreshCw className={`text-bch-green ${isRunning ? 'animate-spin' : ''}`} size={22} />
          <span className="text-xs text-slate-300">Run Tests</span>
        </button>

        <button 
          onClick={() => setShowCreateModal(true)}
          disabled={!coordinatorOnline}
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-purple-500/50 transition-all disabled:opacity-50"
        >
          <Plus className="text-purple-400" size={22} />
          <span className="text-xs text-slate-300">Create Market</span>
        </button>

        <button 
          onClick={loadMarkets}
          disabled={!coordinatorOnline || isLoadingMarkets}
          className="flex flex-col items-center gap-2 p-4 bg-slate-800/50 border border-slate-700 rounded-xl hover:border-blue-500/50 transition-all disabled:opacity-50"
        >
          <RefreshCw className={`text-blue-400 ${isLoadingMarkets ? 'animate-spin' : ''}`} size={22} />
          <span className="text-xs text-slate-300">Refresh Markets</span>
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

      {/* Test Results */}
      {testResults.length > 0 && (
        <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-5 mb-6">
          <div className="flex items-center gap-2 mb-3">
            <Zap className="text-amber-400" size={18} />
            <span className="font-medium text-white">Test Results</span>
          </div>
          <div className="space-y-2">
            {testResults.map(test => (
              <div key={test.id} className="flex items-center justify-between p-2 bg-slate-900/50 rounded-lg">
                <div className="flex items-center gap-2">
                  {test.status === 'running' && <RefreshCw className="text-blue-400 animate-spin" size={14} />}
                  {test.status === 'success' && <CheckCircle className="text-green-400" size={14} />}
                  {test.status === 'error' && <XCircle className="text-red-400" size={14} />}
                  <span className="text-sm text-white">{test.name}</span>
                </div>
                <span className={`text-xs ${
                  test.status === 'success' ? 'text-green-400' :
                  test.status === 'error' ? 'text-red-400' : 'text-slate-400'
                }`}>
                  {test.message}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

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
          const filteredMarkets = markets.filter((m) => m.status === marketFilter);
          return filteredMarkets.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredMarkets.map((market) => {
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
                />
              );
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

      {/* Info Cards */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-gradient-to-br from-blue-500/10 to-purple-500/10 border border-blue-500/20 rounded-xl p-4">
          <h3 className="text-white font-semibold mb-2 flex items-center gap-2 text-sm">
            <FileText size={16} className="text-blue-400" />
            Commands
          </h3>
          <div className="space-y-1.5 text-xs">
            <code className="block text-slate-300 bg-slate-900/50 px-2 py-1.5 rounded">npm run coordinator</code>
            <code className="block text-slate-300 bg-slate-900/50 px-2 py-1.5 rounded">npm run orderbook</code>
            <code className="block text-slate-300 bg-slate-900/50 px-2 py-1.5 rounded">npm run demo:market</code>
          </div>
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
            <li>• Tokens are FREE for testing</li>
          </ul>
        </div>
      </div>

      {/* Create Market Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowCreateModal(false)} />
          
          <div className="relative bg-slate-800 border border-slate-700 rounded-2xl p-6 w-full max-w-md animate-in fade-in zoom-in-95 duration-200">
            <button 
              onClick={() => setShowCreateModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white"
            >
              <X size={20} />
            </button>

            <div className="flex items-center gap-3 mb-6">
              <div className="p-2 bg-purple-500/20 rounded-lg">
                <Plus className="text-purple-400" size={20} />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-white">Create Market</h2>
                <p className="text-sm text-slate-400">Coordinator will deploy the contract</p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm text-slate-400 mb-2">Question</label>
                <textarea
                  value={newMarketQuestion}
                  onChange={(e) => setNewMarketQuestion(e.target.value)}
                  placeholder="Will BCH reach $1000 by end of 2025?"
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 resize-none"
                  rows={3}
                />
              </div>

              {createError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                  {createError}
                </div>
              )}

              <div className="bg-slate-900/50 rounded-lg p-3 text-xs text-slate-400">
                <p className="mb-1">This will:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  <li>Create YES/NO token categories</li>
                  <li>Deploy ConditionalTokens contract</li>
                  <li>Pre-mint 1B tokens of each type</li>
                </ul>
              </div>

              <button
                onClick={handleCreateMarket}
                disabled={isCreating || !newMarketQuestion.trim()}
                className="w-full py-3 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded-lg text-white font-medium transition-colors flex items-center justify-center gap-2"
              >
                {isCreating ? (
                  <>
                    <Loader2 className="animate-spin" size={18} />
                    Creating Market...
                  </>
                ) : (
                  <>
                    <Plus size={18} />
                    Create Market
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
