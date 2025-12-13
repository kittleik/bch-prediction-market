
import React, { useState } from 'react';
import { Market, OutcomeType } from '../types';
import PriceChart from './PriceChart';
import OrderBook from './OrderBook';
import TradeForm from './TradeForm';
import MarketTabs from './MarketTabs';
import MarketInfoModal from './MarketInfoModal';
import FillableOrdersList from './FillableOrdersList';
import { getOrderBook, getMultiOutcomeHistory } from '../constants';
import { ArrowLeft, Share2, Star, Info } from 'lucide-react';
import Button from './Button';

interface MarketDetailProps {
  market: Market;
  relatedMarkets?: Market[]; // Siblings in the same group
  onNavigate: (id: string) => void;
  onBack: () => void;
  /** Market ID for live order book (optional, uses market.id if not specified) */
  marketId?: string;
  /** Enable live order book data from API */
  useLiveOrderBook?: boolean;
  /** YES token category (txid format) for checking holdings */
  yesTokenCategory?: string;
  /** NO token category (txid format) for checking holdings */
  noTokenCategory?: string;
}

const MarketDetail: React.FC<MarketDetailProps> = ({ 
  market, 
  relatedMarkets = [],
  onNavigate, 
  onBack,
  marketId,
  useLiveOrderBook = false,
  yesTokenCategory,
  noTokenCategory,
}) => {
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  // Lifted state for YES/NO selection to synchronize TradeForm and OrderBook
  const [selectedSide, setSelectedSide] = useState<OutcomeType>(OutcomeType.YES);
  
  // Get multi-outcome history data for the chart
  const chartHistory = getMultiOutcomeHistory(market.group || `group_${market.id}`);

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 animate-in fade-in duration-500">
      <MarketInfoModal 
        isOpen={isInfoModalOpen} 
        onClose={() => setIsInfoModalOpen(false)} 
        market={market}
        relatedMarkets={relatedMarkets}
      />

      {/* Header */}
      <div className="mb-6">
        <button 
          onClick={onBack}
          className="flex items-center gap-1 text-slate-400 hover:text-white mb-4 text-sm font-medium transition-colors"
        >
          <ArrowLeft size={16} /> Back to Markets
        </button>
        
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="flex items-start gap-4">
            <div>
              {/* Show group title if part of a group, otherwise show the question */}
              <h1 className="text-2xl font-bold text-white mb-2 leading-tight">
                {market.groupTitle || market.question}
              </h1>
              
              <div className="flex items-center gap-4 text-sm text-slate-400">
                <span className="px-2 py-0.5 bg-slate-800 rounded border border-slate-700">
                  {market.category}
                </span>
                <span>Ends {new Date(market.endDate).toLocaleDateString()}</span>
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <Button 
              variant="outline" 
              size="sm" 
              className="gap-2"
              onClick={() => setIsInfoModalOpen(true)}
            >
              <Info size={14} /> Market Info
            </Button>
            <Button variant="outline" size="sm" className="gap-2">
              <Star size={14} /> Watch
            </Button>
            <Button variant="outline" size="sm" className="gap-2">
              <Share2 size={14} /> Share
            </Button>
          </div>
        </div>
      </div>

      {/* Layout Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Chart & Info (8/12) */}
        <div className="lg:col-span-8 space-y-6">
          <PriceChart 
            data={chartHistory.data} 
            series={chartHistory.series} 
          />
          
          {/* Tabs Section */}
          <MarketTabs market={market} relatedMarkets={relatedMarkets} />
        </div>

        {/* Right Column: Trading & OrderBook (4/12) */}
        <div className="lg:col-span-4 space-y-6">
          <div className="h-auto">
            <TradeForm 
              market={market} 
              relatedMarkets={relatedMarkets} 
              onNavigate={onNavigate} 
              onOpenInfo={() => setIsInfoModalOpen(true)}
              selectedSide={selectedSide}
              onSideChange={setSelectedSide}
              marketId={marketId}
              yesTokenCategory={yesTokenCategory}
              noTokenCategory={noTokenCategory}
            />
          </div>
          <div className="h-[450px]">
            <OrderBook 
              bids={useLiveOrderBook ? undefined : getOrderBook(market.id, selectedSide).bids} 
              asks={useLiveOrderBook ? undefined : getOrderBook(market.id, selectedSide).asks} 
              market={market}
              selectedSide={selectedSide}
              marketId={marketId}
              useLiveData={useLiveOrderBook}
            />
          </div>
          
          {/* Fillable Covenant Orders - Only show for activated markets */}
          {yesTokenCategory && noTokenCategory && marketId && (
            <FillableOrdersList 
              marketId={marketId}
              tokenType={selectedSide}
            />
          )}
        </div>

      </div>
    </div>
  );
};

export default MarketDetail;
