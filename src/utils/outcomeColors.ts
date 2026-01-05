/**
 * Outcome Color Utilities
 *
 * Provides consistent color assignment for multi-outcome markets
 * when explicit colors are not specified.
 */

// Color palette for outcomes
// Note: Avoid green (#10B981) and red (#EF4444) as they conflict with YES/NO colors
const OUTCOME_COLORS = [
  '#3B82F6', // Blue (primary outcome)
  '#F59E0B', // Amber/Orange (secondary outcome - "Sinner" style)
  '#EAB308', // Yellow (third outcome)
  '#8B5CF6', // Purple
  '#EC4899', // Pink
  '#06B6D4', // Cyan
  '#F97316', // Deep Orange
  '#14B8A6', // Teal
];

// Special color for Draw outcomes
const DRAW_COLOR = '#64748b'; // Slate

/**
 * Get a consistent color for an outcome based on its index and label
 *
 * @param index - The outcome's position in the group (0-based)
 * @param label - Optional outcome label (used to detect "Draw")
 * @returns Hex color string
 */
export function getOutcomeColor(index: number, label?: string): string {
  // Special case: Draw outcomes get slate gray
  if (label?.toLowerCase() === 'draw') {
    return DRAW_COLOR;
  }

  return OUTCOME_COLORS[index % OUTCOME_COLORS.length];
}

/**
 * Extract outcome label from a linked market question
 * e.g., "Does 'Chelsea' win?" → "Chelsea"
 *
 * @param question - The market question
 * @returns Extracted label or undefined
 */
export function extractOutcomeLabel(question: string): string | undefined {
  const match = question.match(/Does ["'](.+?)["'] win/i);
  return match ? match[1] : undefined;
}
