import { primaryTab } from '@/config/flowUi'

type PrimaryNavId = ReturnType<typeof primaryTab>

// Track the originating primary tab when navigating into shared secondary pages
// (e.g. Leaderboard / DailyRec / Bilibili / Setting opened from Discover vs Online vs Mine)
const navOriginByTarget = new Map<string, PrimaryNavId>()

const isPrimaryNavId = (id: string): id is PrimaryNavId =>
  id === 'nav_home' || id === 'nav_roam' || id === 'nav_online' || id === 'nav_mine'

export const recordNavOrigin = (fromId: string | null | undefined, toId: string) => {
  if (!toId) return
  if (isPrimaryNavId(toId)) {
    navOriginByTarget.clear()
    return
  }
  if (!fromId || fromId === toId) return
  if (isPrimaryNavId(fromId)) {
    navOriginByTarget.set(toId, fromId)
  } else {
    const inherited = navOriginByTarget.get(fromId)
    if (inherited) navOriginByTarget.set(toId, inherited)
  }
}

export const getBackTarget = (currentId: string): PrimaryNavId => {
  const origin = navOriginByTarget.get(currentId)
  if (origin && origin !== currentId) return origin
  const parent = primaryTab(currentId)
  return parent === currentId ? 'nav_home' : parent
}

export const clearNavOrigins = () => {
  navOriginByTarget.clear()
}
