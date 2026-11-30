// Fishing areas. Each maps to a NOAA tide-prediction station, a NOAA station with live
// water-temp / wind / pressure observations, and a lat/lon for the NWS forecast + sun/moon.

export type AreaKind = 'salt' | 'fresh'

export interface Area {
  id: string
  label: string
  blurb: string
  kind: AreaKind
  lat: number
  lon: number
  tideStation?: string
  tideName?: string
  obsStation: string
  obsName: string
}

export const AREAS: Area[] = [
  {
    id: 'galveston', label: 'Galveston Bay', blurb: 'Texas City Dike, Seawolf, Eagle Point',
    kind: 'salt', lat: 29.38, lon: -94.9, tideStation: '8771450', tideName: 'Galveston Pier 21',
    obsStation: '8771450', obsName: 'Galveston Pier 21',
  },
  {
    id: 'upper-bay', label: 'Upper Galveston Bay', blurb: 'Kemah, Seabrook, Clear Lake, Trinity Bay',
    kind: 'salt', lat: 29.54, lon: -95.01, tideStation: '8770613', tideName: 'Morgans Point',
    obsStation: '8770613', obsName: 'Morgans Point',
  },
  {
    id: 'surfside', label: 'Freeport / Surfside', blurb: 'Surfside beach, Freeport jetties, San Bernard',
    kind: 'salt', lat: 28.95, lon: -95.3, tideStation: '8772447', tideName: 'Freeport (USCG)',
    obsStation: '8771450', obsName: 'Galveston Pier 21',
  },
  {
    id: 'matagorda', label: 'Matagorda / Port O’Connor', blurb: 'Matagorda Bay, Port O’Connor, Seadrift',
    kind: 'salt', lat: 28.45, lon: -96.4, tideStation: '8773701', tideName: 'Port O’Connor',
    obsStation: '8773701', obsName: 'Port O’Connor',
  },
  {
    id: 'corpus', label: 'Corpus Christi', blurb: 'Bob Hall Pier, Padre Island, Laguna Madre',
    kind: 'salt', lat: 27.58, lon: -97.22, tideStation: '8775870', tideName: 'Bob Hall Pier',
    obsStation: '8775870', obsName: 'Bob Hall Pier',
  },
  {
    id: 'sabine', label: 'Sabine Pass', blurb: 'Sabine Lake, Pleasure Island, Texas Point',
    kind: 'salt', lat: 29.73, lon: -93.87, tideStation: '8770570', tideName: 'Sabine Pass North',
    obsStation: '8770613', obsName: 'Morgans Point',
  },
  {
    id: 'pearland', label: 'Pearland Freshwater', blurb: 'Local ponds, lakes and creeks',
    kind: 'fresh', lat: 29.5636, lon: -95.286, obsStation: '8770613', obsName: 'Morgans Point',
  },
]

export const DEFAULT_AREA = AREAS[0]

export function getArea(id: string | undefined): Area {
  return AREAS.find((a) => a.id === id) ?? DEFAULT_AREA
}
