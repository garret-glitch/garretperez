// Static adventure pool for the Adventure (travel) page. Home base: Pearland, TX.
// Places, hours, prices and seasons should be double-checked before relying on them.

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary' | 'cursed'
export type Cost = 'free' | '$' | '$$' | '$$$'
export type TimeBand = 'micro' | 'half' | 'full'
export type Vibe = 'chill' | 'active' | 'foodie' | 'nature' | 'culture' | 'water'
export type Mode = 'date' | 'kid'
export type TimingKind = 'sunrise' | 'goldenhour' | 'sunset' | 'night' | 'sunrise-sunset'

export interface Adventure {
  id: string
  title: string
  emoji: string
  desc: string
  minutes: number
  band: TimeBand
  cost: Cost
  rarity: Rarity
  vibes: Vibe[]
  modes?: Mode[]
  indoor?: boolean
  /** Rough drive from Pearland, in minutes. */
  driveMin?: number
  /** Optional checklist — all tasks must be ticked to finish the quest. */
  tasks?: string[]
  /** Time-of-day quests show real sun/moon times and a "leave by" time. */
  timing?: { kind: TimingKind; leadMin: number; hint?: string }
  /** Show sunset as an extra, without making the quest depend on it. */
  sunsetNote?: boolean
  /** Only available in these months (1-12). */
  months?: number[]
  /** Only available on these weekdays (0 = Sunday). */
  weekdays?: number[]
  note?: string
  /** Mystery destinations never appear in the dice roll — they only come from the wheel's 1% sliver.
   *  The hint is all you see until you accept; the title/desc are the reveal. */
  mystery?: { hint: string }
  /** Submitted by a member and approved by an admin. Merged in at request time (see registerCommunityAdventures). */
  community?: { by: string }
}

export const RARITY_META: Record<Rarity, { label: string; color: string; glow: string }> = {
  common:    { label: 'Common',    color: '#9a9a8a', glow: 'rgba(154,154,138,0.25)' },
  rare:      { label: 'Rare',      color: '#4a90e2', glow: 'rgba(74,144,226,0.35)' },
  epic:      { label: 'Epic',      color: '#a855f7', glow: 'rgba(168,85,247,0.4)' },
  legendary: { label: 'Legendary', color: '#f59e0b', glow: 'rgba(245,158,11,0.5)' },
  cursed:    { label: 'Cursed',    color: '#6aa84f', glow: 'rgba(106,168,79,0.4)' },
}

export const VIBE_LABELS: Record<Vibe, string> = {
  chill: 'Chill', active: 'Active', foodie: 'Foodie', nature: 'Nature', culture: 'Culture', water: 'Water',
}

export const COST_ORDER: Record<Cost, number> = { free: 0, $: 1, $$: 2, $$$: 3 }

export const ADVENTURES: Adventure[] = [
  // ── Micro-adventures ──
  { id: 'new-street', title: "Street You've Never Walked", emoji: '🚶', band: 'micro', minutes: 20, cost: 'free', rarity: 'common',
    vibes: ['chill', 'active'], modes: ['kid', 'date'],
    desc: "Turn down a street you've never been on and find 3 things you've never noticed." },
  { id: 'pond-birds', title: 'Pond Bird Count', emoji: '🦆', band: 'micro', minutes: 15, cost: 'free', rarity: 'common',
    vibes: ['nature', 'chill'], modes: ['kid'],
    desc: 'Sit by any local pond for 10 minutes and count the species you see.' },
  { id: 'stargazing', title: 'Stargazing Mission', emoji: '🔭', band: 'micro', minutes: 45, cost: 'free', rarity: 'rare',
    vibes: ['chill', 'nature'], modes: ['date', 'kid'],
    desc: 'A four-part sky checklist. Tick them all off to finish the mission.',
    tasks: [
      "Name tonight's moon phase",
      'Find one planet',
      'Find one constellation',
      'Spot a satellite or the space station (NASA\'s Spot the Station helps)',
    ],
    timing: { kind: 'night', leadMin: 0, hint: 'Stars and planets show once the sky is dark enough.' } },
  { id: 'mystery-treat', title: 'Mystery Treat', emoji: '🍦', band: 'micro', minutes: 30, cost: '$', rarity: 'common',
    vibes: ['foodie'], modes: ['kid', 'date'],
    desc: "Go to the nearest snow cone, ice cream or kolache spot you've never tried." },
  { id: 'golden-photo', title: 'Golden Hour Photo Walk', emoji: '📷', band: 'micro', minutes: 20, cost: 'free', rarity: 'common',
    vibes: ['chill', 'nature'], modes: ['date'],
    desc: 'One photo only, so make it count.',
    timing: { kind: 'goldenhour', leadMin: 10, hint: 'Warm, low light — best for the photo.' } },

  // ── Half-day ──
  { id: 'hermann-loop', title: 'Hermann Park Loop', emoji: '🌳', band: 'half', minutes: 180, cost: 'free', rarity: 'common', driveMin: 25,
    vibes: ['chill', 'active', 'nature'], modes: ['kid', 'date'],
    desc: 'Japanese garden, paddle boats, mini-train and the reflecting pool.',
    note: 'Paddle boats and the train cost extra — check hours.' },
  { id: 'bayou-bats', title: 'Buffalo Bayou and the Bats', emoji: '🦇', band: 'half', minutes: 180, cost: 'free', rarity: 'rare', driveMin: 30,
    vibes: ['nature', 'active'], modes: ['date', 'kid'], months: [3, 4, 5, 6, 7, 8, 9, 10],
    desc: 'Walk Buffalo Bayou Park, then watch the bats leave the Waugh Drive bridge at dusk.',
    timing: { kind: 'sunset', leadMin: 45, hint: 'The bats usually fly around sunset, so get there early for a spot.' },
    note: 'Bat season runs roughly spring to fall.' },
  { id: 'dike-fishing', title: 'Texas City Dike Fishing', emoji: '🎣', band: 'half', minutes: 180, cost: '$', rarity: 'common', driveMin: 50,
    vibes: ['water', 'chill'], modes: ['kid'],
    desc: 'Drop a line off the dike and see what bites.',
    note: 'Check fishing license rules and the dike fee.' },
  { id: 'armand-bayou', title: 'Armand Bayou Nature Center', emoji: '🐊', band: 'half', minutes: 180, cost: '$', rarity: 'common', driveMin: 30,
    vibes: ['nature', 'chill'], modes: ['kid'],
    desc: 'Boardwalks, trails and wildlife on the bayou.' },
  { id: 'discovery-green', title: 'Discovery Green Downtown', emoji: '🏙️', band: 'half', minutes: 120, cost: 'free', rarity: 'common', driveMin: 30,
    vibes: ['chill', 'culture'], modes: ['kid', 'date'],
    desc: 'Park lawns, skyline views and food nearby.' },
  { id: 'skyline-golden', title: 'Skyline Golden Hour', emoji: '🌇', band: 'half', minutes: 120, cost: 'free', rarity: 'common', driveMin: 30,
    vibes: ['chill', 'culture'], modes: ['date'],
    desc: 'Take the classic Houston skyline photo from Eleanor Tinsley Park on the bayou.',
    timing: { kind: 'goldenhour', leadMin: 20, hint: 'Be set up before the light turns gold.' } },
  { id: 'orange-show', title: 'Orange Show and Beer Can House', emoji: '🍊', band: 'half', minutes: 120, cost: '$', rarity: 'rare', driveMin: 30,
    vibes: ['culture'], modes: ['date', 'kid'],
    desc: "Houston's famous folk-art sites, built by hand out of everything.",
    note: 'Check opening days — they are not open every day.' },
  { id: 'arboretum', title: 'Houston Arboretum Trails', emoji: '🌲', band: 'half', minutes: 120, cost: 'free', rarity: 'common', driveMin: 35,
    vibes: ['nature', 'chill'], modes: ['kid', 'date'],
    desc: 'Quiet woods and trails inside the city.' },
  { id: 'san-jacinto', title: 'San Jacinto Monument', emoji: '🗼', band: 'half', minutes: 180, cost: '$', rarity: 'rare', driveMin: 40,
    vibes: ['culture'], modes: ['kid', 'date'],
    desc: 'Ride to the top, look over the battleground and read the history.' },
  { id: 'heights-ride', title: 'Heights Bike Trail Ride', emoji: '🚴', band: 'half', minutes: 120, cost: 'free', rarity: 'common', driveMin: 30,
    vibes: ['active'], modes: ['date'],
    desc: 'Ride the hike-and-bike trail through the Heights.' },
  { id: 'taco-crawl', title: 'Taco Crawl', emoji: '🌮', band: 'half', minutes: 180, cost: '$$', rarity: 'rare',
    vibes: ['foodie'], modes: ['date'],
    desc: 'Visit 3 taco spots, order one thing at each and rate them.',
    tasks: ['Taco spot #1 — rated', 'Taco spot #2 — rated', 'Taco spot #3 — rated'] },

  // ── Full-day ──
  { id: 'galveston-seawall', title: 'Galveston Seawall Day', emoji: '🏖️', band: 'full', minutes: 480, cost: '$$', rarity: 'common', driveMin: 50,
    vibes: ['water', 'chill', 'foodie'], modes: ['kid', 'date'],
    desc: 'Seawall walk, beach, Pleasure Pier and seafood.' },
  { id: 'bolivar-ferry', title: 'Bolivar Ferry Crossing', emoji: '⛴️', band: 'full', minutes: 300, cost: 'free', rarity: 'rare', driveMin: 50,
    vibes: ['water', 'chill'], modes: ['kid', 'date'],
    desc: 'Ride the free ferry from Galveston and watch for dolphins.' },
  { id: 'gator-hunt', title: 'Brazos Bend Gator Hunt', emoji: '🐊', band: 'full', minutes: 360, cost: '$', rarity: 'rare', driveMin: 40,
    vibes: ['nature', 'active'], modes: ['kid'],
    desc: 'Spot alligators from the trails and take photos from a safe distance.',
    note: 'Keep well back from alligators and never feed them.' },
  { id: 'space-center', title: 'Space Center Houston Mission', emoji: '🚀', band: 'full', minutes: 360, cost: '$$', rarity: 'rare', driveMin: 35, indoor: true,
    vibes: ['culture'], modes: ['kid', 'date'],
    desc: 'Tram tour, Mission Control and the rockets.' },
  { id: 'moody-gardens', title: 'Moody Gardens', emoji: '🐠', band: 'full', minutes: 360, cost: '$$', rarity: 'common', driveMin: 55, indoor: true,
    vibes: ['nature', 'culture'], modes: ['kid'],
    desc: 'Aquarium pyramid, rainforest and beach.' },
  { id: 'surfside-day', title: 'Surfside or Quintana Beach Day', emoji: '🌊', band: 'full', minutes: 480, cost: '$', rarity: 'rare', driveMin: 55,
    vibes: ['water', 'chill'], modes: ['kid', 'date'],
    desc: 'A beach day with a surf-fishing line out.',
    note: 'Watch for rip currents and check beach conditions.' },
  { id: 'zoo-day', title: 'Houston Zoo Day', emoji: '🦒', band: 'full', minutes: 300, cost: '$$', rarity: 'common', driveMin: 25,
    vibes: ['nature', 'active'], modes: ['kid'],
    desc: 'Visit every area of the zoo.' },
  { id: 'menil-rothko', title: 'Menil and Rothko Chapel', emoji: '🖼️', band: 'half', minutes: 240, cost: 'free', rarity: 'rare', driveMin: 30, indoor: true,
    vibes: ['culture', 'chill'], modes: ['date'],
    desc: 'Two free art stops in one afternoon.' },
  { id: 'nat-science-combo', title: 'Natural Science and Hermann Park Combo', emoji: '🦖', band: 'full', minutes: 360, cost: '$$', rarity: 'common', driveMin: 25, indoor: true,
    vibes: ['culture', 'nature'], modes: ['kid'],
    desc: 'The museum in the morning, then the park.' },

  // ── Epic and Legendary ──
  { id: 'observatory-night', title: 'George Observatory Night', emoji: '🔭', band: 'half', minutes: 240, cost: '$', rarity: 'epic', driveMin: 40,
    vibes: ['nature', 'culture'], modes: ['date', 'kid'], weekdays: [6],
    desc: 'Look through the big telescopes at Brazos Bend on a public night.',
    timing: { kind: 'night', leadMin: 0, hint: 'Telescopes open after dark.' },
    note: 'Public nights only (usually Saturdays) — check the schedule and tickets.' },
  { id: 'dolphin-tour', title: 'Galveston Dolphin Boat Tour', emoji: '🐬', band: 'half', minutes: 180, cost: '$$', rarity: 'epic', driveMin: 55,
    vibes: ['water'], modes: ['kid', 'date'],
    desc: 'A boat tour out on the water to find dolphins.',
    note: 'Book ahead and check the schedule.' },
  { id: 'gulf-challenge', title: 'Sunrise to Sunset Gulf Challenge', emoji: '🌅', band: 'full', minutes: 840, cost: '$$', rarity: 'legendary', driveMin: 50,
    vibes: ['water', 'active'], modes: ['date'],
    desc: 'Sunrise on a Galveston beach, a fish off the jetty, then sunset at the pier.',
    tasks: ['Watch the sunrise on the beach', 'Fish off the jetty', 'Watch the sunset at the pier'],
    timing: { kind: 'sunrise-sunset', leadMin: 15, hint: 'An early start — add it to your calendar for a wake-up alarm.' } },
  { id: 'three-biome', title: 'Three-Biome Day', emoji: '🗺️', band: 'full', minutes: 780, cost: '$$', rarity: 'legendary', driveMin: 50,
    vibes: ['nature', 'active', 'water'], modes: ['date'],
    desc: 'Beach at sunrise, Brazos Bend swamp at noon, the city skyline at night.',
    tasks: ['Beach at sunrise', 'Swamp at midday', 'City skyline at night'],
    timing: { kind: 'sunrise-sunset', leadMin: 15, hint: 'An early start — add it to your calendar for a wake-up alarm.' } },

  // ── Rainy-day and at-home ──
  { id: 'blanket-fort', title: 'Blanket Fort Expedition', emoji: '🏰', band: 'micro', minutes: 60, cost: 'free', rarity: 'common', indoor: true,
    vibes: ['chill'], modes: ['kid'],
    desc: 'Build the fort, pick a "destination", and tell stories inside.' },
  { id: 'backyard-campout', title: 'Backyard Campout', emoji: '⛺', band: 'half', minutes: 600, cost: '$', rarity: 'rare',
    vibes: ['nature', 'chill'], modes: ['kid', 'date'],
    desc: 'Tent, s\'mores and a flashlight story.' },
  { id: 'rainy-museum', title: 'Rainy-Day Museum Run', emoji: '🏛️', band: 'half', minutes: 180, cost: '$$', rarity: 'common', driveMin: 30, indoor: true,
    vibes: ['culture'], modes: ['kid', 'date'],
    desc: 'Pick a museum and see just one wing, properly.' },
  { id: 'cook-away', title: "Cook Somewhere You've Never Been", emoji: '🍳', band: 'half', minutes: 120, cost: '$', rarity: 'common', indoor: true,
    vibes: ['foodie', 'chill'], modes: ['date', 'kid'],
    desc: 'Pick a country or region and cook one dish from it.' },
  { id: 'map-night', title: 'Neighborhood Map Night', emoji: '🗺️', band: 'micro', minutes: 60, cost: 'free', rarity: 'common', indoor: true,
    vibes: ['chill'], modes: ['kid'],
    desc: 'Draw a map of your neighborhood and mark where you want to go next.' },
  { id: 'puddle-patrol', title: 'Puddle Stomp Patrol', emoji: '☔', band: 'micro', minutes: 30, cost: 'free', rarity: 'common',
    vibes: ['active', 'nature'], modes: ['kid'],
    desc: 'Boots on — find the 5 biggest puddles.' },

  // ── Date and kid modes ──
  { id: 'picnic', title: 'Picnic', emoji: '🧺', band: 'half', minutes: 120, cost: '$', rarity: 'common', driveMin: 25, sunsetNote: true,
    vibes: ['chill', 'foodie'], modes: ['date'],
    desc: 'A plain picnic at Hermann Park or along the bayou, with a conversation-starter card.' },
  { id: 'dessert-crawl', title: 'Dessert Crawl', emoji: '🍰', band: 'half', minutes: 120, cost: '$$', rarity: 'common',
    vibes: ['foodie'], modes: ['date'],
    desc: 'Three desserts at three places.',
    tasks: ['Dessert #1', 'Dessert #2', 'Dessert #3'] },
  { id: 'zoo-hunt', title: 'Zoo Scavenger Hunt', emoji: '🦓', band: 'half', minutes: 240, cost: '$$', rarity: 'common', driveMin: 25,
    vibes: ['nature', 'active'], modes: ['kid'],
    desc: 'Find 5 animals from a list you make before you go.' },

  // ── Mystery destinations (wheel-only; hint until accepted) ──
  { id: 'mystery-bishops-palace', title: "Bishop's Palace, Galveston", emoji: '🏰', band: 'half', minutes: 150, cost: '$$', rarity: 'legendary', driveMin: 55,
    vibes: ['culture'], modes: ['date', 'kid'],
    mystery: { hint: 'A castle with no moat, built beside the sea for a congressman and his family — and it stood through the great storm of 1900.' },
    desc: 'Tour Galveston\'s Victorian "castle" — stained glass, carved staircases and a view from the top.',
    note: 'Check tour times and ticket prices before you go.' },
  { id: 'mystery-anahuac', title: 'Anahuac Wildlife Refuge Drive', emoji: '🦩', band: 'full', minutes: 300, cost: 'free', rarity: 'legendary', driveMin: 75,
    vibes: ['nature', 'chill'], modes: ['date', 'kid'],
    mystery: { hint: 'Marsh, gators and pink-feathered waders — an hour-plus east, where the Gulf Coast is still wild.' },
    desc: 'Drive and walk the marsh trails at Anahuac National Wildlife Refuge and count every bird and gator you spot.',
    note: 'Check which roads and trails are open, and keep well back from alligators.' },
  { id: 'mystery-botanic-garden', title: 'Houston Botanic Garden', emoji: '🌺', band: 'half', minutes: 150, cost: '$', rarity: 'legendary', driveMin: 25,
    vibes: ['nature', 'chill'], modes: ['date', 'kid'],
    mystery: { hint: 'It used to be a golf course. Now the fairways grow orchids and the skyline is the backdrop.' },
    desc: 'Wander the gardens built on an old golf course, with the downtown skyline in the distance.',
    note: 'Check hours and ticketing before you go.' },
  { id: 'mystery-cistern', title: 'The Cistern at Buffalo Bayou Park', emoji: '🕳️', band: 'micro', minutes: 60, cost: '$', rarity: 'legendary', driveMin: 30, indoor: true,
    vibes: ['culture'], modes: ['date', 'kid'],
    mystery: { hint: 'Under a city park hides a forest of concrete columns, and a single clap echoes for about seventeen seconds.' },
    desc: "Step down into Houston's old underground water reservoir and listen to the echo.",
    note: 'Visits are by tour or event only — check the schedule and book ahead.' },
  { id: 'mystery-elissa', title: 'Tall Ship Elissa', emoji: '⛵', band: 'half', minutes: 150, cost: '$', rarity: 'legendary', driveMin: 55,
    vibes: ['culture', 'water'], modes: ['date', 'kid'],
    mystery: { hint: 'Launched in 1877 and still afloat — a three-masted sailing ship docked on the island.' },
    desc: 'Climb aboard the 1877 tall ship Elissa at the Texas Seaport Museum in Galveston.',
    note: 'Check hours and ticket prices before you go.' },
  { id: 'mystery-chinatown', title: 'Chinatown Snack Hunt', emoji: '🥟', band: 'half', minutes: 150, cost: '$$', rarity: 'legendary', driveMin: 25,
    vibes: ['foodie'], modes: ['date', 'kid'],
    mystery: { hint: 'One long boulevard of dumplings, bakeries and boba. Pick the counter you cannot read and order something new.' },
    desc: 'Work your way along Bellaire Boulevard and try three things you have never eaten.',
    tasks: ['A bakery treat', 'A savoury dish', 'A drink you have never had'] },

  // ── Cursed rolls (a natural 1) ──
  { id: 'cursed-restaurant', title: 'First Restaurant You See', emoji: '💀', band: 'micro', minutes: 60, cost: '$$', rarity: 'cursed',
    vibes: ['foodie'], modes: ['date', 'kid'],
    desc: 'You must eat at the first place you pass. No U-turns, no review checking.' },
  { id: 'cursed-left-turns', title: 'Left-Turn Challenge', emoji: '↰', band: 'micro', minutes: 30, cost: 'free', rarity: 'cursed',
    vibes: ['active'], modes: ['date', 'kid'],
    desc: 'Turn left at every light for 20 minutes, then work out where you are.',
    note: 'Obey traffic rules and have a passenger (or a map) ready.' },
  { id: 'cursed-kid-navigator', title: 'Kid Navigator', emoji: '🧭', band: 'micro', minutes: 30, cost: 'free', rarity: 'cursed',
    vibes: ['chill'], modes: ['kid'],
    desc: 'Your child picks every turn for 30 minutes. Safe destinations only.' },
]

/** Wheel-only mystery destinations. */
export const MYSTERY_ADVENTURES = ADVENTURES.filter(a => a.mystery)

export const ADVENTURE_BY_ID: Record<string, Adventure> = Object.fromEntries(
  ADVENTURES.map(a => [a.id, a]),
)

/**
 * Swap the approved member-submitted adventures into the pool (replacing any from a previous call).
 * Idempotent, so it is safe to call during render on both the server and the client.
 */
export function registerCommunityAdventures(list: Adventure[]) {
  for (let i = ADVENTURES.length - 1; i >= 0; i--) {
    if (ADVENTURES[i].community) { delete ADVENTURE_BY_ID[ADVENTURES[i].id]; ADVENTURES.splice(i, 1) }
  }
  for (const a of list) {
    if (ADVENTURE_BY_ID[a.id]) continue // never shadow a built-in
    ADVENTURES.push(a)
    ADVENTURE_BY_ID[a.id] = a
  }
}
