// "Pack for me" lists. Every adventure has its own essentials (below); packFor() then adds
// extras that depend on the day (season), time of day, who's coming and how far you drive.

import type { Adventure } from './adventures'
import { monthOf } from './sun'

export interface PackList {
  /** What this particular adventure needs. */
  main: string[]
  /** Added automatically: season, time of day, kids, long drives. */
  extra: string[]
  /** Fishing adventures link to the gear panel on the Fishing page. */
  fishingLink: boolean
}

/** Per-adventure essentials. Every adventure id must have an entry (checked in the build script). */
const PACK: Record<string, string[]> = {
  // Micro
  'new-street': ['Comfortable walking shoes', 'Water bottle', 'A notes app for your 3 discoveries'],
  'pond-birds': ['Binoculars (or phone zoom)', 'Notebook and pencil for the tally', 'Merlin Bird ID or a field guide', 'Snack for the wait'],
  'stargazing': ['Red-light flashlight (or phone on night mode)', 'Blanket or folding chairs', 'Star-chart app (SkyView or Stellarium)', 'NASA Spot the Station alert', 'Binoculars (optional)'],
  'mystery-treat': ['Card or a little cash', 'Wet wipes', 'Someone to share the first bite'],
  'golden-photo': ['Phone or camera with a clean lens', 'Comfortable walking shoes'],

  // Half day
  'hermann-loop': ['Walking shoes', 'Water bottles', 'Cash or card for paddle boats and the mini-train', 'Picnic blanket', 'Snacks'],
  'bayou-bats': ['Bug spray (dusk means mosquitoes)', 'Blanket or camp chair', 'Water', 'Phone steadied on a rail for night photos'],
  'dike-fishing': ['Rod, reel and spare line', 'Hooks, weights and a few lures', 'Bait (shrimp works)', 'Pliers and a net', 'Cooler with ice', 'Cash or card for the dike fee', 'Texas fishing license (needed at 17 and up)'],
  'armand-bayou': ['Bug spray', 'Water', 'Closed-toe walking shoes', 'Binoculars', 'Cash or card for admission'],
  'discovery-green': ['Water bottle', 'Blanket for the lawn', 'Card for downtown parking', 'A frisbee or ball'],
  'skyline-golden': ['Phone or camera, plus a tripod or steady rail', 'Clean lens', 'Bug spray', 'Folding chair or blanket'],
  'orange-show': ['Cash or card for admission', 'Phone for photos', 'Comfortable walking shoes', 'Water'],
  'arboretum': ['Closed-toe walking shoes', 'Bug spray', 'Water', 'Nature-ID app or journal'],
  'san-jacinto': ['Card for the observation-deck ticket', 'Camera', 'Water', 'Windbreaker (it blows up top)'],
  'heights-ride': ['Bikes (or rentals) and helmets', 'Water bottles', 'Bike lock', 'Tire pump or patch kit', 'Phone mount or pocket for maps'],
  'taco-crawl': ['Cash and a card for three stops', 'Wet wipes', 'Notes app for ratings', 'A light appetite — pace yourself'],
  'menil-rothko': ['Comfortable walking shoes', 'Phone on silent', 'Quiet voices', 'Water bottle'],
  'observatory-night': ['Warm layers (open fields get cold)', 'Red-light flashlight', 'Ticket or confirmation', 'Folding chairs', 'Bug spray'],
  'dolphin-tour': ['Booked tickets', 'Sunglasses and hat', 'Windbreaker', 'Camera with zoom', 'Motion-sickness remedy if you need it'],
  'backyard-campout': ['Tent', 'Sleeping bags and pads', 'Flashlights or headlamps', "S'mores: graham crackers, chocolate, marshmallows", 'Fire pit or camp stove (check local burn rules)', 'Water', 'A ghost story'],
  'rainy-museum': ['Umbrella or rain jacket', 'Card for tickets', 'Comfortable shoes', 'Water bottle', 'A snack for the car'],
  'cook-away': ['Recipe on your phone or printed', 'Ingredients from a grocery run', 'Apron', 'Music from that region', 'Camera for the finished plate'],
  'picnic': ['Blanket', 'Food and drinks in a basket or bag', 'Plates, cups and utensils', 'Napkins and wipes', 'Conversation-starter cards', 'Trash bag'],
  'dessert-crawl': ['Cash and a card for three stops', 'Wet wipes', 'Notes app for ratings', 'Forks to share'],
  'zoo-hunt': ['Your animal list, made before you go', 'Pencil', 'Zoo tickets', 'Refillable water bottles', 'Snacks'],

  // Full day
  'galveston-seawall': ['Swimsuits and towels', 'Sandals or water shoes', 'Beach bag with drinks and snacks', 'Cash or card for parking and the pier', 'Change of clothes', 'Shade umbrella'],
  'bolivar-ferry': ['Camera or phone for dolphin watching', 'Windbreaker (breezy on deck)', 'Snacks', 'Binoculars (optional)', 'Water'],
  'gator-hunt': ['Bug spray', 'Lots of water', 'Binoculars or zoom lens', 'Closed-toe walking shoes', 'Cash or card for park entry', 'Trail snacks'],
  'space-center': ['Card for tickets', 'Light jacket (the A/C is strong)', 'Comfortable shoes', 'Water bottle', 'Phone or camera'],
  'moody-gardens': ['Card for tickets', 'Light layer for the cool aquarium', 'Water bottle', 'Change of clothes for the kids', 'Swimsuit if you plan on the beach'],
  'surfside-day': ['Surf rod and rod holder', 'Bait and tackle', 'Texas fishing license (needed at 17 and up)', 'Towels, umbrella and chairs', 'Cooler with ice and drinks', 'Water shoes', 'Beach wagon', 'Cash or card for beach parking'],
  'zoo-day': ['Tickets (buy ahead)', 'Stroller or wagon', 'Refillable water bottles', 'Snacks', 'Comfortable shoes', 'Wet wipes'],
  'nat-science-combo': ['Card for museum tickets', 'Light layer', 'Comfortable shoes', 'Water bottles', 'Snacks'],
  'gulf-challenge': ['Alarm set for an early start', 'Rod, reel, tackle and bait for the jetty', 'Texas fishing license (needed at 17 and up)', 'Thermos of coffee and a breakfast', 'Towels and a change of clothes', 'Cooler', 'Full tank of gas'],
  'three-biome': ['Alarm set for an early start', 'Full tank of gas', 'Three looks: beach, swamp trail, city', 'Bug spray', 'Cooler with water and snacks', 'Binoculars', 'Camera and a charger', 'Closed-toe shoes for the swamp trail'],

  // At home / rainy
  'blanket-fort': ['Blankets, sheets and pillows', 'Clothespins or clips', 'String lights or flashlights', 'Snacks', 'A storybook', 'A "destination" sign for the fort'],
  'map-night': ['Big sheet of paper', 'Pencils and markers', 'Stickers for pins', 'A printed neighborhood map (optional)', 'Snacks'],
  'puddle-patrol': ['Rain boots', 'Rain jacket', 'Towel for the car', 'Dry socks', 'A stick or tape measure to rate the puddles'],

  // Cursed
  'cursed-restaurant': ['Card for the bill', 'An open mind (no U-turns, no review checking)'],
  'cursed-left-turns': ['Full tank of gas', 'A passenger or a map ready', 'Phone charged for the "where am I" reveal', 'Snacks'],
  'cursed-kid-navigator': ['The navigator (and their directions)', 'A short list of safe destinations', 'Snacks', 'Patience'],

  // Mystery
  'mystery-bishops-palace': ['Card for tour tickets', 'Comfortable shoes (lots of stairs)', 'Camera', 'Water'],
  'mystery-anahuac': ['Bug spray', 'Binoculars', 'Lots of water', 'Closed-toe shoes', 'Full tank of gas', 'Snacks and a cooler'],
  'mystery-botanic-garden': ['Card for tickets', 'Walking shoes', 'Water bottle', 'Camera for the blooms'],
  'mystery-cistern': ['Booked tour ticket', 'Light jacket (cool underground)', 'Phone — try a clap and record the echo'],
  'mystery-elissa': ['Card for tickets', 'Flat shoes with grip for the deck', 'Camera', 'Hat'],
  'mystery-chinatown': ['Cash (some counters are cash-only)', 'Wet wipes', 'Notes app to rate each find', 'An empty stomach'],
}

/** Which adventures have fishing gear to link to. */
const FISHING_IDS = new Set(['dike-fishing', 'surfside-day', 'gulf-challenge'])

export function packFor(a: Adventure, dateStr: string): PackList {
  const main = ['Phone charged — you need a photo to finish the quest', ...(PACK[a.id] ?? [])]
  const extra: string[] = []
  const month = monthOf(dateStr)
  const outdoors = !a.indoor
  const hot = month >= 5 && month <= 9
  const cold = month === 12 || month <= 2
  const kid = !!a.modes?.includes('kid')

  if (outdoors && a.band !== 'micro') {
    if (hot) extra.push('Sunscreen and a hat', 'Extra water — it is hot out there')
    else extra.push('Sunscreen (the Texas sun works year-round)')
  }
  if (outdoors && cold) extra.push('A jacket — winter mornings and evenings run cool')
  if (outdoors && hot && a.timing && a.timing.kind !== 'goldenhour') extra.push('Bug spray')
  if (a.timing && ['night', 'sunset', 'sunrise-sunset'].includes(a.timing.kind)) extra.push('Flashlight or headlamp')
  if (kid && a.band !== 'micro') extra.push('Snacks and water for the kids', 'Wet wipes and a spare change of clothes')
  if (a.driveMin && a.driveMin >= 40) extra.push('Gas in the tank and a charger for the drive')
  if (outdoors && a.band !== 'micro') extra.push('Umbrella or rain jacket if the sky looks iffy')

  // Don't repeat anything already listed.
  const have = new Set(main.map(s => s.toLowerCase()))
  return {
    main,
    extra: extra.filter(s => !have.has(s.toLowerCase())),
    fishingLink: FISHING_IDS.has(a.id),
  }
}

export const PACK_IDS = Object.keys(PACK)
