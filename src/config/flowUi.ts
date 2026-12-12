/** Apply the Chinese UI upgrade once, preserving subsequent language choices. */
export const migrateFlowUi = (saved: Partial<LX.AppSetting> | null): Partial<LX.AppSetting> => {
  if ((saved?.['flow.uiRevision'] ?? 0) >= 1) return saved!
  return { ...saved, 'flow.uiRevision': 1, 'common.langId': 'zh_cn' }
}

export const FLOW_TABS = [
  { id: 'nav_home', label: '发现', icon: 'home' },
  { id: 'nav_roam', label: '漫游', icon: 'svg:roam' },
  { id: 'nav_online', label: '乐库', icon: 'svg:album-disc' },
  { id: 'nav_mine', label: '我的', icon: 'svg:artist' },
] as const

export const primaryTab = (id: string): (typeof FLOW_TABS)[number]['id'] => {
  if (id === 'nav_roam') return 'nav_roam'
  if (['nav_online', 'nav_songlist', 'nav_top', 'nav_daily_rec', 'nav_recommendations', 'nav_bilibili', 'nav_onedrive', 'nav_webdav'].includes(id)) return 'nav_online'
  if (['nav_mine', 'nav_local', 'nav_setting', 'nav_love', 'nav_play_history', 'nav_listening', 'nav_followed_artists', 'nav_subscribed_albums', 'nav_my_playlist'].includes(id)) return 'nav_mine'
  return 'nav_home'
}
