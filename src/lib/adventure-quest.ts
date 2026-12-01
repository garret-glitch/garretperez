export interface QuestDTO {
  id: string
  adventureId: string
  rarity: string
  status: string
  plannedFor: string
  tasksDone: number[]
  completedDay: string | null
  xpAwarded: number
  hasPhoto: boolean
}

export function serializeQuest(q: any): QuestDTO {
  let tasksDone: number[] = []
  try { tasksDone = JSON.parse(q.tasksDone || '[]') } catch {}
  return {
    id: q.id,
    adventureId: q.adventureId,
    rarity: q.rarity,
    status: q.status,
    plannedFor: q.plannedFor,
    tasksDone,
    completedDay: q.completedDay ?? null,
    xpAwarded: q.xpAwarded ?? 0,
    hasPhoto: !!q.hasPhoto,
  }
}
