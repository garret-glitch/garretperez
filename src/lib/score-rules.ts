// Server-side plausibility rules for leaderboard scores. Scores are produced
// client-side, so these bounds can't make cheating impossible — they reject
// forged, out-of-range and spam submissions and keep boards sane.
interface Rule { min: number; max: number; minIntervalSec: number }

export const SCORE_RULES: Record<string, Rule> = {
  'snake':         { min: 10, max: 10,        minIntervalSec: 20 },
  'breakout':      { min: 32, max: 32,        minIntervalSec: 30 },
  'pong':          { min: 5,  max: 5,         minIntervalSec: 20 },
  'whack-a-mole':  { min: 10, max: 200,       minIntervalSec: 20 },
  'wine-trivia':   { min: 7,  max: 10,        minIntervalSec: 20 },
  'matching':      { min: 8,  max: 200,       minIntervalSec: 15 }, // moves; 8 pairs => 8 is perfect
  'ballgame':      { min: 1,  max: 100_000,   minIntervalSec: 5 },
  'dragball':      { min: 1,  max: 100_000,   minIntervalSec: 5 },
  'wine-stocker':  { min: 1,  max: 1_000_000, minIntervalSec: 10 },
  'pirate-carnage':{ min: 1,  max: 5_000_000, minIntervalSec: 30 },
  'dress-empress': { min: 1,  max: 500,       minIntervalSec: 3 },
}

export function validateScore(game: string, score: number): string | null {
  const rule = SCORE_RULES[game]
  if (!rule) return 'Unknown game.'
  if (!Number.isFinite(score) || !Number.isInteger(score)) return 'Score must be a whole number.'
  if (score < rule.min || score > rule.max) return 'Score out of range.'
  return null
}
