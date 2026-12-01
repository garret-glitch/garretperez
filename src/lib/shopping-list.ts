// Turns free-text recipe ingredient lines into a merged, aisle-grouped shopping list.

export type Parsed = { qty: number | null; unit: string; name: string; raw: string }
export type ListItem = { key: string; qty: number | null; unit: string; name: string; aisle: string; from: string[] }

const UNICODE_FRAC: Record<string, number> = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 }

const UNIT_ALIASES: Record<string, string> = {
  cup: 'cup', cups: 'cup', c: 'cup',
  tablespoon: 'tbsp', tablespoons: 'tbsp', tbsp: 'tbsp', tbs: 'tbsp', tbsps: 'tbsp',
  teaspoon: 'tsp', teaspoons: 'tsp', tsp: 'tsp', tsps: 'tsp',
  ounce: 'oz', ounces: 'oz', oz: 'oz',
  pound: 'lb', pounds: 'lb', lb: 'lb', lbs: 'lb',
  gram: 'g', grams: 'g', g: 'g', kg: 'kg',
  ml: 'ml', liter: 'l', liters: 'l', l: 'l',
  clove: 'clove', cloves: 'clove',
  can: 'can', cans: 'can',
  pinch: 'pinch', dash: 'dash',
  slice: 'slice', slices: 'slice',
  stick: 'stick', sticks: 'stick',
  bunch: 'bunch', bunches: 'bunch',
  package: 'pkg', packages: 'pkg', pkg: 'pkg',
}

const AISLES: Array<[string, RegExp]> = [
  ['Produce', /\b(onion|garlic|tomato|potato|lettuce|spinach|pepper|carrot|celery|lemon|lime|apple|banana|berry|berries|avocado|cilantro|parsley|basil|mushroom|cucumber|broccoli|zucchini|ginger|scallion|herb|kale|cabbage|corn|squash|orange|grape)\w*/i],
  ['Meat & Seafood', /\b(chicken|beef|steak|brisket|pork|bacon|sausage|turkey|lamb|ham|shrimp|salmon|fish|tuna|ground|ribs?|lobster|crab)\b/i],
  ['Dairy & Eggs', /\b(milk|cheese|butter|cream|yogurt|egg|eggs|sour cream|parmesan|mozzarella|cheddar)\b/i],
  ['Bakery', /\b(bread|bun|buns|tortilla|roll|rolls|bagel|pita|naan)\b/i],
  ['Pantry', /\b(flour|sugar|rice|pasta|noodle|oil|vinegar|sauce|stock|broth|bean|beans|lentil|oat|honey|syrup|salt|pepper|spice|cumin|paprika|oregano|cinnamon|vanilla|baking|yeast|cocoa|chocolate|nut|nuts|peanut|almond|mustard|ketchup|mayo|soy)\w*/i],
  ['Frozen', /\b(frozen|ice cream)\b/i],
  ['Drinks & Wine', /\b(wine|beer|juice|soda|water|coffee|tea)\b/i],
]

export function aisleFor(name: string): string {
  for (const [aisle, re] of AISLES) if (re.test(name)) return aisle
  return 'Other'
}

function parseNumber(tok: string): number | null {
  if (UNICODE_FRAC[tok] != null) return UNICODE_FRAC[tok]
  if (/^\d+\/\d+$/.test(tok)) { const [a, b] = tok.split('/').map(Number); return b ? a / b : null }
  if (/^\d*\.?\d+$/.test(tok)) return Number(tok)
  const m = tok.match(/^(\d+)([½⅓⅔¼¾⅛])$/)
  if (m) return Number(m[1]) + UNICODE_FRAC[m[2]]
  return null
}

export function parseIngredient(line: string): Parsed | null {
  const text = line.trim().replace(/^[-*•◆]\s*/, '')
  if (!text) return null
  const toks = text.split(/\s+/)
  let qty: number | null = null
  let i = 0
  // quantity: "1", "1/2", "1 1/2", "½", "1½"
  const first = parseNumber(toks[0])
  if (first != null) {
    qty = first; i = 1
    const second = toks[1] ? parseNumber(toks[1]) : null
    if (second != null && Number.isInteger(first) && toks[1].match(/^(\d+\/\d+|[½⅓⅔¼¾⅛])$/)) { qty = first + second; i = 2 }
  }
  let unit = ''
  const u = toks[i]?.toLowerCase().replace(/[.,]$/, '')
  if (u && UNIT_ALIASES[u]) { unit = UNIT_ALIASES[u]; i++ }
  if (toks[i]?.toLowerCase() === 'of') i++
  const name = toks.slice(i).join(' ').replace(/\(.*?\)/g, '').replace(/,.*$/, '').trim()
  if (!name) return null
  return { qty, unit, name, raw: text }
}

function normName(n: string) {
  let t = n.toLowerCase().replace(/\b(?:fresh|large|small|medium|chopped|diced|minced|sliced|ground|whole|optional)\b/g, '').replace(/\s+/g, ' ').trim()
  if (/ies$/.test(t)) t = t.slice(0, -3) + 'y'
  else if (/(ss|us)$/.test(t)) return t
  else if (/oes$/.test(t)) t = t.slice(0, -2)
  else if (/s$/.test(t)) t = t.slice(0, -1)
  return t
}

export function buildList(
  entries: Array<{ recipe: string; lines: string[]; scale: number }>,
  extras: string[] = [],
): ListItem[] {
  const map = new Map<string, ListItem>()
  const add = (p: Parsed, scale: number, from: string) => {
    const n = normName(p.name)
    const key = `${n}|${p.unit}`
    const qty = p.qty == null ? null : p.qty * scale
    const hit = map.get(key)
    if (hit) {
      if (qty != null) hit.qty = (hit.qty ?? 0) + qty
      if (!hit.from.includes(from)) hit.from.push(from)
    } else {
      map.set(key, { key, qty, unit: p.unit, name: p.name, aisle: aisleFor(p.name), from: [from] })
    }
  }
  for (const e of entries) for (const l of e.lines) { const p = parseIngredient(l); if (p) add(p, e.scale, e.recipe) }
  for (const l of extras) { const p = parseIngredient(l); if (p) add(p, 1, 'Added by me') }
  return Array.from(map.values())
}

export function fmtQty(q: number | null): string {
  if (q == null) return ''
  const whole = Math.floor(q + 1e-9)
  const frac = q - whole
  const fr: Array<[number, string]> = [[0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']]
  const f = fr.find(([v]) => Math.abs(frac - v) < 0.04)
  if (frac < 0.04) return String(whole)
  if (f) return whole ? `${whole}${f[1]}` : f[1]
  return String(Math.round(q * 100) / 100)
}

export const AISLE_ORDER = ['Produce', 'Meat & Seafood', 'Dairy & Eggs', 'Bakery', 'Pantry', 'Frozen', 'Drinks & Wine', 'Other']

export const STORES: Array<{ label: string; url: (q: string) => string }> = [
  { label: 'H-E-B', url: q => `https://www.heb.com/search?q=${encodeURIComponent(q)}` },
  { label: 'Walmart', url: q => `https://www.walmart.com/search?q=${encodeURIComponent(q)}` },
  { label: 'Instacart', url: q => `https://www.instacart.com/store/s?k=${encodeURIComponent(q)}` },
  { label: 'Target', url: q => `https://www.target.com/s?searchTerm=${encodeURIComponent(q)}` },
]

export function itemKey(p: Pick<Parsed, 'name' | 'unit'>): string {
  return `${normName(p.name)}|${p.unit}`
}
