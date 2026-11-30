import type { Metadata } from 'next'
import ConditionsSection from './ConditionsSection'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: "Fishing Conditions | Garret's World",
  description: 'Hourly fishing forecast for the Texas coast and Pearland ponds: tides, moon periods, wind, weather and a 0-100 bite score with the best windows each day.',
}

export default function FishingConditionsPage({ searchParams }: { searchParams: { area?: string; day?: string } }) {
  return (
    <ConditionsSection
      areaParam={searchParams.area}
      dayParam={searchParams.day}
      basePath="/skills/fishing/conditions"
      standalone
    />
  )
}
