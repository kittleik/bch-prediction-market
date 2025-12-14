/**
 * ProbabilityIndicator Component
 * 
 * Shows whether probabilities sum to ~100% (fair pricing)
 * or if arbitrage opportunity exists.
 * 
 * - Green: Probabilities sum to ~100% (within 5% tolerance)
 * - Red: Arbitrage exists (over/under priced)
 */

import React from 'react';
import { AlertTriangle, CheckCircle, TrendingDown, TrendingUp } from 'lucide-react';

interface ProbabilityIndicatorProps {
  /** Sum of all outcome probabilities (should be ~1.0) */
  total: number;
  /** Whether to show detailed breakdown */
  showDetails?: boolean;
  /** Size variant */
  size?: 'sm' | 'md' | 'lg';
}

const ProbabilityIndicator: React.FC<ProbabilityIndicatorProps> = ({
  total,
  showDetails = false,
  size = 'md',
}) => {
  const percentage = Math.round(total * 100);
  const tolerance = 5; // 5% tolerance
  const isFair = Math.abs(percentage - 100) <= tolerance;
  const isOverpriced = percentage > 100 + tolerance;
  const isUnderpriced = percentage < 100 - tolerance;
  
  // Size variants
  const sizeClasses = {
    sm: {
      container: 'px-2 py-1 text-xs',
      icon: 12,
    },
    md: {
      container: 'px-3 py-1.5 text-sm',
      icon: 14,
    },
    lg: {
      container: 'px-4 py-2 text-base',
      icon: 16,
    },
  };
  
  const { container, icon } = sizeClasses[size];
  
  if (isFair) {
    return (
      <div className={`inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 ${container}`}>
        <CheckCircle size={icon} />
        <span className="font-medium">{percentage}%</span>
        {showDetails && (
          <span className="text-emerald-300/70 ml-1">Fair pricing</span>
        )}
      </div>
    );
  }
  
  if (isOverpriced) {
    return (
      <div className={`inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-400 ${container}`}>
        <TrendingUp size={icon} />
        <span className="font-medium">{percentage}%</span>
        {showDetails && (
          <span className="text-rose-300/70 ml-1">Overpriced</span>
        )}
      </div>
    );
  }
  
  if (isUnderpriced) {
    return (
      <div className={`inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 ${container}`}>
        <TrendingDown size={icon} />
        <span className="font-medium">{percentage}%</span>
        {showDetails && (
          <span className="text-amber-300/70 ml-1">Arbitrage opportunity</span>
        )}
      </div>
    );
  }
  
  // Default state (shouldn't reach here)
  return (
    <div className={`inline-flex items-center gap-1.5 rounded-full bg-slate-500/10 border border-slate-500/30 text-slate-400 ${container}`}>
      <AlertTriangle size={icon} />
      <span className="font-medium">{percentage}%</span>
    </div>
  );
};

export default ProbabilityIndicator;
