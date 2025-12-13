import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useWallet, toTokenAddress } from '../src/wallet';
import { 
  checkCoordinatorHealth, 
  listMarkets, 
  createMarket,
  getCoordinatorInfo,
  buyTokens,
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
  Copy,
  ExternalLink,
  Coins,
  FileText,
  Zap,
  AlertTriangle,
  Server,
  X,
  Loader2,
  TrendingUp,
  Clock,
  ShoppingCart,
  ThumbsUp,
  ThumbsDown,
  Gavel,
  Trophy
} from 'lucide-react';

type TestResult = {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'success' | 'error';
  message?: string;
  txid?: string;
};

export default function Playground() {
  const navigate = useNavigate();
  const { isConnected, address, balance, isLoadingBalance, refreshBalance } = useWallet();
  const [testResults, setTestResults] = useState<TestResult[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  
  // Coordinator state
  const [coordinatorOnline, setCoordinatorOnline] = useState(false);
  const [coordinatorInfo, setCoordinatorInfo] = useState<CoordinatorInfo | null>(null);
  const [markets, setMarkets] = useState<StoredMarket[]>([]);
  const [marketSupplies, setMarketSupplies] = useState<Map<string, MarketSupply>>(new Map());
  const [isLoadingMarkets, setIsLoadingMarkets] = useState(false);
  
  // Create market modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newMarketQuestion, setNewMarketQuestion] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Buy modal
  const [showBuyModal, setShowBuyModal] = useState(false);
  const [buyMarket, setBuyMarket] = useState<StoredMarket | null>(null);
  const [buyTokenType, setBuyTokenType] = useState<'yes' | 'no'>('yes');
  const [buyAmount, setBuyAmount] = useState('1000');
  const [isBuying, setIsBuying] = useState(false);
  const [buyError, setBuyError] = useState<string | null>(null);
  const [buySuccess, setBuySuccess] = useState<{ txid: string; amount: string } | null>(null);

  // Resolve state (per-market)
  const [resolvingMarket, setResolvingMarket] = useState<string | null>(null);
  const [resolveOutcome, setResolveOutcome] = useState<Map<string, 0 | 1>>(new Map());
  const [resolveError, setResolveError] = useState<string | null>(null);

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
      
      // Load supplies for each market
      const supplies = new Map<string, MarketSupply>();
      for (const market of data) {
        try {
          const supply = await getMarketSupply(market.id);
          supplies.set(market.id, supply);
        } catch (e) {
          console.error(`Failed to get supply for ${market.id}:`, e);
        }
      }
      setMarketSupplies(supplies);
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

  const openBuyModal = (market: StoredMarket, tokenType: 'yes' | 'no') => {
    setBuyMarket(market);
    setBuyTokenType(tokenType);
    setBuyAmount('1000');
    setBuyError(null);
    setBuySuccess(null);
    setShowBuyModal(true);
  };

  const handleBuyTokens = async () => {
    if (!buyMarket || !address) return;
    
    setIsBuying(true);
    setBuyError(null);
    setBuySuccess(null);
    
    try {
      // Convert address to token address format using proper encoding
      const tokenAddr = toTokenAddress(address);
      console.log('[Buy] Token address:', tokenAddr);
      
      const result = await buyTokens(buyMarket.id, {
        amount: parseInt(buyAmount),
        tokenType: buyTokenType,
        recipientTokenAddress: tokenAddr,
      });
      
      console.log('Buy result:', result);
      setBuySuccess({ txid: result.txid, amount: result.amount });
      
      // Refresh balance and market supply
      await refreshBalance();
      await loadMarkets();
      
    } catch (err: any) {
      console.error('Buy failed:', err);
      setBuyError(err.message || 'Failed to buy tokens');
    } finally {
      setIsBuying(false);
    }
  };

  const handleResolveMarket = async (marketId: string) => {
    const outcome = resolveOutcome.get(marketId);
    if (outcome === undefined) {
      setResolveError('Please select an outcome');
      return;
    }
    
    setResolvingMarket(marketId);
    setResolveError(null);
    
    try {
      const result = await resolveMarket(marketId, { outcome });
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

  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

  const copyToClipboard = async (text: string) => {
    await navigator.clipboard.writeText(text);
  };

  const formatSupply = (supply: string | undefined) => {
    if (!supply) return 'TBD';
    const num = BigInt(supply);
    if (num >= 1000000000n) return `${(Number(num) / 1e9).toFixed(2)}B`;
    if (num >= 1000000n) return `${(Number(num) / 1e6).toFixed(2)}M`;
    if (num >= 1000n) return `${(Number(num) / 1e3).toFixed(1)}K`;
    return num.toString();
  };

  // TOKEN_SCALE: 100,000 raw units = 1 share
  const TOKEN_SCALE = 100000n;
  
  const formatTokenAmount = (amount: bigint) => {
    // Convert from raw units to shares
    const shares = Number(amount) / Number(TOKEN_SCALE);
    
    if (shares >= 1000000) return `${(shares / 1e6).toFixed(2)}M`;
    if (shares >= 1000) return `${(shares / 1e3).toFixed(1)}K`;
    if (shares >= 1) return shares.toLocaleString();
    // Handle fractional shares
    return shares.toFixed(2);
  };

  // Find market info for a token category
  // Note: Electrum returns category in little-endian format (yesCategory/noCategory)
  const getTokenMarketInfo = (category: string): { market: StoredMarket; type: 'yes' | 'no' } | null => {
    for (const market of markets) {
      // Compare against both formats (some APIs return txid format, others return category format)
      if (market.yesCategory === category || market.yesCategoryTxid === category) {
        return { market, type: 'yes' };
      }
      if (market.noCategory === category || market.noCategoryTxid === category) {
        return { market, type: 'no' };
      }
    }
    return null;
  };

  // Get user's token holdings mapped to markets
  const getUserHoldings = () => {
    if (!balance || balance.tokens.size === 0) return [];
    
    const holdings: Array<{
      category: string;
      amount: bigint;
      market: StoredMarket | null;
      type: 'yes' | 'no' | 'unknown';
    }> = [];
    
    for (const [category, info] of balance.tokens.entries()) {
      if (info.fungible > 0n) {
        const marketInfo = getTokenMarketInfo(category);
        holdings.push({
          category,
          amount: info.fungible,
          market: marketInfo?.market || null,
          type: marketInfo?.type || 'unknown',
        });
      }
    }
    
    return holdings;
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

      {/* My Holdings */}
      {isConnected && balance && balance.tokens.size > 0 && (
        <div className="bg-gradient-to-r from-purple-500/10 via-pink-500/10 to-orange-500/10 border border-purple-500/30 rounded-xl p-5 mb-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Coins className="text-purple-400" size={18} />
              <span className="font-medium text-white">My Holdings</span>
              <span className="px-2 py-0.5 bg-purple-500/20 text-purple-400 rounded-full text-xs">
                {balance.tokens.size} token{balance.tokens.size > 1 ? 's' : ''}
              </span>
            </div>
            <button 
              onClick={refreshBalance} 
              disabled={isLoadingBalance}
              className="text-slate-400 hover:text-white transition-colors"
            >
              <RefreshCw size={14} className={isLoadingBalance ? 'animate-spin' : ''} />
            </button>
          </div>
          
          <div className="space-y-3">
            {getUserHoldings().map((holding) => {
              const isYes = holding.type === 'yes';
              const isNo = holding.type === 'no';
              const isResolved = holding.market?.status === 'resolved';
              const isWinner = isResolved && holding.market?.outcome === holding.type;
              const isLoser = isResolved && holding.market?.outcome !== holding.type;
              
              return (
                <div 
                  key={holding.category}
                  className={`p-3 rounded-lg border ${
                    isWinner ? 'bg-gradient-to-r from-amber-500/20 to-yellow-500/20 border-amber-500/50' :
                    isLoser ? 'bg-slate-800/30 border-slate-700/50' :
                    isYes ? 'bg-green-500/10 border-green-500/30' :
                    isNo ? 'bg-red-500/10 border-red-500/30' :
                    'bg-slate-800/50 border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className={`p-2 rounded-lg ${
                        isWinner ? 'bg-amber-500/30' :
                        isLoser ? 'bg-slate-700/50' :
                        isYes ? 'bg-green-500/20' : isNo ? 'bg-red-500/20' : 'bg-slate-700'
                      }`}>
                        {isWinner ? (
                          <Trophy className="text-amber-400" size={16} />
                        ) : isYes ? (
                          <ThumbsUp className={isLoser ? 'text-slate-500' : 'text-green-400'} size={16} />
                        ) : isNo ? (
                          <ThumbsDown className={isLoser ? 'text-slate-500' : 'text-red-400'} size={16} />
                        ) : (
                          <Coins className="text-slate-400" size={16} />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className={`font-semibold ${
                            isWinner ? 'text-amber-400' :
                            isLoser ? 'text-slate-500' :
                            isYes ? 'text-green-400' : isNo ? 'text-red-400' : 'text-slate-300'
                          }`}>
                            {holding.type.toUpperCase()}
                            {isWinner && ' 🏆'}
                            {isLoser && ' (lost)'}
                          </span>
                          {holding.market && (
                            <span className="text-slate-500 text-xs">•</span>
                          )}
                          <span className={`text-sm truncate max-w-[200px] ${isLoser ? 'text-slate-500' : 'text-white'}`}>
                            {holding.market?.question || 'Unknown market'}
                          </span>
                        </div>
                        <code className="text-slate-500 text-xs">
                          {holding.category.slice(0, 8)}...{holding.category.slice(-4)}
                        </code>
                      </div>
                    </div>
                    
                    <div className="text-right flex items-center gap-3">
                      <div>
                        <span className={`font-mono font-bold ${
                          isWinner ? 'text-amber-400' :
                          isLoser ? 'text-slate-500' :
                          isYes ? 'text-green-400' : isNo ? 'text-red-400' : 'text-white'
                        }`}>
                          {formatTokenAmount(holding.amount)}
                        </span>
                        <span className={`text-xs block ${isLoser ? 'text-slate-600' : 'text-slate-500'}`}>
                          {isLoser ? 'worthless' : 'shares'}
                        </span>
                      </div>
                      
                      {/* Redeem button for winners */}
                      {isWinner && (
                        <button
                          className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 rounded-lg text-slate-900 text-xs font-semibold transition-colors flex items-center gap-1"
                          onClick={() => {
                            // For now, just show alert - redemption requires more work
                            alert(`Redemption coming soon!\nYou have ${formatTokenAmount(holding.amount)} winning ${holding.type.toUpperCase()} shares.`);
                          }}
                        >
                          <Coins size={12} />
                          Redeem
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          
          {getUserHoldings().length === 0 && balance.tokens.size > 0 && (
            <p className="text-slate-500 text-sm text-center py-4">
              You have tokens but they're not from any known markets.
              <br />
              <span className="text-xs">Click "Refresh Markets" to load market data.</span>
            </p>
          )}
        </div>
      )}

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

      {/* Markets List */}
      <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-5 mb-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="text-bch-green" size={18} />
            <span className="font-medium text-white">Markets ({markets.length})</span>
          </div>
          {!coordinatorOnline && (
            <span className="text-xs text-slate-500">Start coordinator to see markets</span>
          )}
        </div>

        {markets.length > 0 ? (
          <div className="space-y-4">
            {markets.map(market => {
              const supply = marketSupplies.get(market.id);
              return (
                <div 
                  key={market.id} 
                  className="p-4 bg-slate-900/50 rounded-xl border border-slate-700 hover:border-slate-600 transition-colors"
                >
                  {/* Market Header - Clickable to navigate to detail page */}
                  <div 
                    className="flex items-start justify-between mb-3 cursor-pointer group"
                    onClick={() => navigate(`/market/${market.id}`)}
                  >
                    <h3 className="text-white font-medium flex-1 pr-4 group-hover:text-blue-400 transition-colors">{market.question}</h3>
                    <span className={`px-2 py-0.5 rounded text-xs flex items-center gap-1 ${
                      market.status === 'resolved'
                        ? market.outcome === 'yes'
                          ? 'bg-green-500/20 text-green-400'
                          : 'bg-red-500/20 text-red-400'
                        : market.status === 'active' 
                          ? 'bg-blue-500/20 text-blue-400' 
                          : 'bg-yellow-500/20 text-yellow-400'
                    }`}>
                      {market.status === 'resolved' && <Trophy size={12} />}
                      {market.status === 'pending' ? '⏳ pending' : 
                       market.status === 'resolved' ? `${market.outcome?.toUpperCase()} wins` :
                       market.status}
                    </span>
                  </div>

                  {/* YES/NO Options */}
                  <div className="grid grid-cols-2 gap-3 mb-4">
                    {/* YES Option */}
                    <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-3">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <ThumbsUp className="text-green-400" size={16} />
                          <span className="text-green-400 font-semibold">YES</span>
                        </div>
                        {supply && (
                          <span className="text-xs text-green-400/70">
                            {formatSupply(supply.yesSupply)} available
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => market.status === 'active' ? openBuyModal(market, 'yes') : navigate(`/market/${market.id}`)}
                        disabled={!isConnected || market.status === 'resolved'}
                        className="w-full py-2 bg-green-500/20 hover:bg-green-500/30 border border-green-500/50 rounded-lg text-green-400 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                      >
                        <ShoppingCart size={14} />
                        {market.status === 'active' ? 'Buy YES' : market.status === 'resolved' ? 'Resolved' : 'Place YES Order'}
                      </button>
                    </div>

                    {/* NO Option */}
                    <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-3">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <ThumbsDown className="text-red-400" size={16} />
                          <span className="text-red-400 font-semibold">NO</span>
                        </div>
                        {supply && (
                          <span className="text-xs text-red-400/70">
                            {formatSupply(supply.noSupply)} available
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => market.status === 'active' ? openBuyModal(market, 'no') : navigate(`/market/${market.id}`)}
                        disabled={!isConnected || market.status === 'resolved'}
                        className="w-full py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 rounded-lg text-red-400 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                      >
                        <ShoppingCart size={14} />
                        {market.status === 'active' ? 'Buy NO' : market.status === 'resolved' ? 'Resolved' : 'Place NO Order'}
                      </button>
                    </div>
                  </div>

                  {/* Resolve Market Section - Only for active markets */}
                  {market.status === 'active' && (
                    <div className="mb-4 p-3 bg-purple-500/10 border border-purple-500/30 rounded-lg">
                      <div className="flex items-center gap-2 mb-2">
                        <Gavel className="text-purple-400" size={16} />
                        <span className="text-purple-400 font-medium text-sm">Resolve Market</span>
                        <span className="text-xs text-slate-500">(Admin/Testing)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={resolveOutcome.get(market.id) ?? ''}
                          onChange={(e) => {
                            const newMap = new Map(resolveOutcome);
                            newMap.set(market.id, parseInt(e.target.value) as 0 | 1);
                            setResolveOutcome(newMap);
                          }}
                          className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                        >
                          <option value="">Select outcome...</option>
                          <option value="1">YES wins</option>
                          <option value="0">NO wins</option>
                        </select>
                        <button
                          onClick={() => handleResolveMarket(market.id)}
                          disabled={resolvingMarket === market.id || resolveOutcome.get(market.id) === undefined}
                          className="px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:bg-slate-700 disabled:cursor-not-allowed rounded-lg text-white text-sm font-medium transition-colors flex items-center gap-2"
                        >
                          {resolvingMarket === market.id ? (
                            <>
                              <Loader2 className="animate-spin" size={14} />
                              Resolving...
                            </>
                          ) : (
                            <>
                              <Gavel size={14} />
                              Resolve
                            </>
                          )}
                        </button>
                      </div>
                      {resolveError && resolvingMarket === null && (
                        <p className="text-red-400 text-xs mt-2">{resolveError}</p>
                      )}
                    </div>
                  )}

                  {/* Resolved Status */}
                  {market.status === 'resolved' && (
                    <div className={`mb-4 p-3 rounded-lg border ${
                      market.outcome === 'yes' 
                        ? 'bg-green-500/10 border-green-500/30' 
                        : 'bg-red-500/10 border-red-500/30'
                    }`}>
                      <div className="flex items-center gap-2">
                        <Trophy className={market.outcome === 'yes' ? 'text-green-400' : 'text-red-400'} size={18} />
                        <span className={`font-semibold ${market.outcome === 'yes' ? 'text-green-400' : 'text-red-400'}`}>
                          Market Resolved: {market.outcome?.toUpperCase()} wins!
                        </span>
                      </div>
                    </div>
                  )}
                  
                  {/* Market Details */}
                  <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                    <div>
                      <span className="text-slate-500">Contract</span>
                      {market.contractAddress ? (
                        <div className="flex items-center gap-1 mt-0.5">
                          <code className="text-slate-400">{market.contractAddress.slice(0, 20)}...</code>
                          <button onClick={() => copyToClipboard(market.contractAddress)} className="text-slate-500 hover:text-white">
                            <Copy size={10} />
                          </button>
                        </div>
                      ) : (
                        <p className="text-slate-500 mt-0.5 italic">Pending activation</p>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-500">Total Supply</span>
                      <p className="text-slate-300 mt-0.5">
                        {market.tokenSupply ? `${Number(market.tokenSupply).toLocaleString()} each` : 'TBD'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <Clock size={12} />
                      {new Date(market.createdAt).toLocaleDateString()}
                    </div>
                    {market.contractAddress ? (
                      <a 
                        href={`https://chipnet.imaginary.cash/address/${market.contractAddress}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                      >
                        View on Explorer <ExternalLink size={10} />
                      </a>
                    ) : (
                      <span className="text-xs text-slate-500">Awaiting first trade</span>
                    )}
                  </div>

                  {/* Connect wallet hint */}
                  {!isConnected && (
                    <div className="mt-3 p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg text-amber-400 text-xs text-center">
                      Connect your wallet to buy tokens
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-8 text-slate-500">
            <FileText size={32} className="mx-auto mb-2 opacity-50" />
            <p className="text-sm">No markets yet</p>
            {coordinatorOnline && (
              <button 
                onClick={() => setShowCreateModal(true)}
                className="mt-2 text-purple-400 hover:text-purple-300 text-sm"
              >
                Create the first market →
              </button>
            )}
          </div>
        )}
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

      {/* Buy Tokens Modal */}
      {showBuyModal && buyMarket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowBuyModal(false)} />
          
          <div className="relative bg-slate-800 border border-slate-700 rounded-2xl p-6 w-full max-w-md animate-in fade-in zoom-in-95 duration-200">
            <button 
              onClick={() => setShowBuyModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white"
            >
              <X size={20} />
            </button>

            <div className="flex items-center gap-3 mb-6">
              <div className={`p-2 rounded-lg ${buyTokenType === 'yes' ? 'bg-green-500/20' : 'bg-red-500/20'}`}>
                {buyTokenType === 'yes' ? (
                  <ThumbsUp className="text-green-400" size={20} />
                ) : (
                  <ThumbsDown className="text-red-400" size={20} />
                )}
              </div>
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Buy {buyTokenType.toUpperCase()} Tokens
                </h2>
                <p className="text-sm text-slate-400 truncate max-w-[300px]">{buyMarket.question}</p>
              </div>
            </div>

            <div className="space-y-4">
              {/* Token Type Selection */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setBuyTokenType('yes')}
                  className={`p-3 rounded-lg border-2 transition-colors ${
                    buyTokenType === 'yes'
                      ? 'border-green-500 bg-green-500/20 text-green-400'
                      : 'border-slate-700 bg-slate-900/50 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  <ThumbsUp className="mx-auto mb-1" size={20} />
                  <span className="font-medium">YES</span>
                </button>
                <button
                  onClick={() => setBuyTokenType('no')}
                  className={`p-3 rounded-lg border-2 transition-colors ${
                    buyTokenType === 'no'
                      ? 'border-red-500 bg-red-500/20 text-red-400'
                      : 'border-slate-700 bg-slate-900/50 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  <ThumbsDown className="mx-auto mb-1" size={20} />
                  <span className="font-medium">NO</span>
                </button>
              </div>

              {/* Amount */}
              <div>
                <label className="block text-sm text-slate-400 mb-2">Amount</label>
                <input
                  type="number"
                  value={buyAmount}
                  onChange={(e) => setBuyAmount(e.target.value)}
                  min="1"
                  max="1000000"
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50"
                  placeholder="1000"
                />
                <div className="flex gap-2 mt-2">
                  {[100, 1000, 10000, 100000].map(amt => (
                    <button
                      key={amt}
                      onClick={() => setBuyAmount(amt.toString())}
                      className="flex-1 py-1 text-xs bg-slate-700/50 hover:bg-slate-700 rounded text-slate-300"
                    >
                      {amt >= 1000 ? `${amt/1000}K` : amt}
                    </button>
                  ))}
                </div>
              </div>

              {/* Recipient */}
              <div>
                <label className="block text-sm text-slate-400 mb-2">Recipient (your token address)</label>
                <div className="bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-slate-300 text-sm font-mono truncate">
                  {address ? toTokenAddress(address) : 'Not connected'}
                </div>
              </div>

              {buyError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                  {buyError}
                </div>
              )}

              {buySuccess && (
                <div className="p-3 bg-green-500/10 border border-green-500/30 rounded-lg text-green-400 text-sm">
                  <p className="font-medium mb-1">✓ Tokens sent successfully!</p>
                  <p className="text-xs">Amount: {buySuccess.amount} tokens</p>
                  <a 
                    href={`https://chipnet.imaginary.cash/tx/${buySuccess.txid}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-blue-400 hover:underline flex items-center gap-1 mt-1"
                  >
                    View transaction <ExternalLink size={10} />
                  </a>
                </div>
              )}

              <div className="bg-slate-900/50 rounded-lg p-3 text-xs text-slate-400">
                <p>🎁 <span className="text-amber-400">FREE for testing!</span> On mainnet, you'd pay BCH for tokens.</p>
              </div>

              <button
                onClick={handleBuyTokens}
                disabled={isBuying || !address || buySuccess !== null}
                className={`w-full py-3 rounded-lg font-medium transition-colors flex items-center justify-center gap-2 ${
                  buyTokenType === 'yes'
                    ? 'bg-green-600 hover:bg-green-500 disabled:bg-slate-700'
                    : 'bg-red-600 hover:bg-red-500 disabled:bg-slate-700'
                } text-white disabled:cursor-not-allowed`}
              >
                {isBuying ? (
                  <>
                    <Loader2 className="animate-spin" size={18} />
                    Sending Tokens...
                  </>
                ) : buySuccess ? (
                  <>
                    <CheckCircle size={18} />
                    Tokens Received!
                  </>
                ) : (
                  <>
                    <ShoppingCart size={18} />
                    Get {buyAmount} {buyTokenType.toUpperCase()} Tokens
                  </>
                )}
              </button>

              {buySuccess && (
                <button
                  onClick={() => {
                    setShowBuyModal(false);
                    refreshBalance();
                  }}
                  className="w-full py-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-300 text-sm"
                >
                  Close
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
