/**
 * Market Categories and Subcategories
 *
 * Used for categorizing prediction markets and filtering in the UI.
 */

export const MARKET_CATEGORIES = {
  Sports: ['NFL', 'NBA', 'Football', 'Tennis', 'UFC', 'Boxing', 'Golf', 'Baseball', 'Hockey', 'Other'],
  Politics: ['US Elections', 'International', 'Policy', 'Other'],
  Crypto: ['Bitcoin', 'Ethereum', 'Altcoins', 'DeFi', 'NFTs', 'Other'],
  Finance: ['Stocks', 'Commodities', 'Forex', 'Interest Rates', 'Other'],
  Entertainment: ['Movies', 'Music', 'Awards', 'TV', 'Gaming', 'Other'],
  Science: ['Space', 'Climate', 'Technology', 'Medicine', 'Other'],
  Other: ['Miscellaneous'],
} as const;

/**
 * Sports Competitions
 *
 * Maps subcategories to their competitions/leagues.
 * The `key` matches The Odds API sport_key for oracle integration.
 */
export const SPORTS_COMPETITIONS: Record<string, Array<{ key: string; name: string }>> = {
  // Keys use `soccer_*` prefix to match The Odds API sport_key identifiers
  Football: [
    { key: 'soccer_epl', name: 'English Premier League (EPL)' },
    { key: 'soccer_spain_la_liga', name: 'La Liga (Spain)' },
    { key: 'soccer_germany_bundesliga', name: 'Bundesliga (Germany)' },
    { key: 'soccer_italy_serie_a', name: 'Serie A (Italy)' },
    { key: 'soccer_france_ligue_one', name: 'Ligue 1 (France)' },
    { key: 'soccer_uefa_champs_league', name: 'UEFA Champions League' },
    { key: 'soccer_uefa_europa_league', name: 'UEFA Europa League' },
    { key: 'soccer_fifa_world_cup', name: 'FIFA World Cup' },
    { key: 'soccer_usa_mls', name: 'MLS (USA)' },
  ],
  NFL: [
    { key: 'americanfootball_nfl', name: 'NFL Regular Season' },
    { key: 'americanfootball_nfl_super_bowl', name: 'Super Bowl' },
  ],
  NBA: [
    { key: 'basketball_nba', name: 'NBA Regular Season' },
    { key: 'basketball_nba_championship', name: 'NBA Finals' },
  ],
  Tennis: [
    { key: 'tennis_atp_australian_open', name: 'Australian Open' },
    { key: 'tennis_atp_french_open', name: 'French Open' },
    { key: 'tennis_atp_wimbledon', name: 'Wimbledon' },
    { key: 'tennis_atp_us_open', name: 'US Open' },
  ],
  UFC: [
    { key: 'mma_mixed_martial_arts', name: 'UFC Events' },
  ],
  Boxing: [
    { key: 'boxing_boxing', name: 'Boxing Events' },
  ],
  Golf: [
    { key: 'golf_pga', name: 'PGA Tour' },
    { key: 'golf_masters_tournament', name: 'The Masters' },
  ],
  Baseball: [
    { key: 'baseball_mlb', name: 'MLB Regular Season' },
    { key: 'baseball_mlb_world_series', name: 'World Series' },
  ],
  Hockey: [
    { key: 'icehockey_nhl', name: 'NHL Regular Season' },
    { key: 'icehockey_nhl_championship', name: 'Stanley Cup' },
  ],
};

export type CategoryName = keyof typeof MARKET_CATEGORIES;
export type SubcategoryName<T extends CategoryName> = (typeof MARKET_CATEGORIES)[T][number];

/**
 * Check if a string is a valid category
 */
export function isValidCategory(category: string): category is CategoryName {
  return category in MARKET_CATEGORIES;
}

/**
 * Check if a subcategory is valid for a given category
 */
export function isValidSubcategory(category: string, subcategory: string): boolean {
  if (!isValidCategory(category)) return false;
  return (MARKET_CATEGORIES[category] as readonly string[]).includes(subcategory);
}

/**
 * Get all subcategories for a given category
 */
export function getSubcategories(category: CategoryName): readonly string[] {
  return MARKET_CATEGORIES[category];
}

/**
 * Get all category names
 */
export function getCategoryNames(): CategoryName[] {
  return Object.keys(MARKET_CATEGORIES) as CategoryName[];
}

/**
 * Check if a subcategory has competitions
 */
export function hasCompetitions(category: string, subcategory: string): boolean {
  return category === 'Sports' && subcategory in SPORTS_COMPETITIONS;
}

/**
 * Get competitions for a sports subcategory
 */
export function getCompetitions(subcategory: string): Array<{ key: string; name: string }> {
  return SPORTS_COMPETITIONS[subcategory] || [];
}

/**
 * Validate a competition key for a subcategory
 */
export function isValidCompetition(subcategory: string, competitionKey: string): boolean {
  const competitions = SPORTS_COMPETITIONS[subcategory];
  if (!competitions) return false;
  return competitions.some(c => c.key === competitionKey);
}

/**
 * Get competition name from key
 */
export function getCompetitionName(competitionKey: string): string | null {
  for (const competitions of Object.values(SPORTS_COMPETITIONS)) {
    const found = competitions.find(c => c.key === competitionKey);
    if (found) return found.name;
  }
  return null;
}
