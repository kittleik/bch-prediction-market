import React from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { MultiOutcomeChartPoint, OutcomeSeries, ChartTimeRange, CHART_RANGE_CONFIG } from '../types';

interface PriceChartProps {
  data: MultiOutcomeChartPoint[];
  series: OutcomeSeries[];
  selectedRange: ChartTimeRange;
  onRangeChange: (range: ChartTimeRange) => void;
  isLoading?: boolean;
}

const RANGES: ChartTimeRange[] = ['1H', '1D', '1W', 'ALL'];

const PriceChart: React.FC<PriceChartProps> = ({ data, series, selectedRange, onRangeChange, isLoading }) => {
  // Custom tooltip component with colored dots
  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-slate-800 border border-slate-600 rounded-lg p-3 shadow-lg">
          <p className="text-slate-400 text-xs mb-2">{label}</p>
          {payload.map((entry: any, index: number) => {
            const seriesItem = series.find(s => s.id === entry.dataKey);
            return (
              <div key={index} className="flex items-center gap-2 py-0.5">
                <div 
                  className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: seriesItem?.color || entry.color }}
                />
                <span className="text-slate-300 text-sm">
                  {seriesItem?.label || entry.dataKey}:
                </span>
                <span className="text-white text-sm font-medium">
                  {(entry.value * 100).toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="w-full h-[300px] bg-market-card rounded-xl border border-slate-700 p-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-slate-400 text-sm font-medium">
          {CHART_RANGE_CONFIG[selectedRange].label}
          {isLoading && <span className="ml-2 text-xs text-slate-500">Loading...</span>}
        </h3>
        <div className="flex gap-2">
          {RANGES.map((range) => (
            <button
              key={range}
              onClick={() => onRangeChange(range)}
              disabled={isLoading}
              className={`px-2 py-1 rounded text-xs cursor-pointer transition-colors ${
                selectedRange === range
                  ? 'bg-slate-700 text-white'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              } ${isLoading ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              {range}
            </button>
          ))}
        </div>
      </div>
      
      <ResponsiveContainer width="100%" height="85%">
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
          <XAxis 
            dataKey="date" 
            hide 
          />
          <YAxis 
            domain={[0, 1]} 
            tick={{ fontSize: 12, fill: '#94a3b8' }} 
            tickFormatter={(value) => `${Math.round(value * 100)}%`}
            orientation="right"
            axisLine={false}
            tickLine={false}
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend 
            wrapperStyle={{ paddingTop: '10px' }}
            formatter={(value) => {
              const seriesItem = series.find(s => s.id === value);
              return <span style={{ color: '#94a3b8', fontSize: '12px' }}>{seriesItem?.label || value}</span>;
            }}
          />
          {series.map((s) => (
            <Line
              key={s.id}
              type="monotone"
              dataKey={s.id}
              stroke={s.color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};

export default PriceChart;
