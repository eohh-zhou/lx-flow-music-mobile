import { setNavActiveId } from './common'
import type { SettingScreenIds } from '@/screens/Home/Views/Setting/Main'

let searchFocusRequested = false
export const openDiscoverySearch = () => {
  searchFocusRequested = true
  setNavActiveId('nav_search')
}
export const consumeSearchFocus = () => {
  const focus = searchFocusRequested
  searchFocusRequested = false
  return focus
}

let settingEntry: SettingScreenIds | null = null
export const openSettingSection = (id: SettingScreenIds | null = null) => {
  settingEntry = id
  setNavActiveId('nav_setting')
}
export const consumeSettingEntry = () => {
  const id = settingEntry
  settingEntry = null
  return id
}
