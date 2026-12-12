import { useEffect, useState, type ComponentType } from 'react'
import { View } from 'react-native'
import { useNavActiveId } from '@/store/common/hook'
import { type NAV_ID_Type } from '@/config/constant'
import Discovery from '../Views/Discovery'
import Search from '../Views/Search'
import SongList from '../Views/SongList'
import Mylist from '../Views/Mylist'
import Leaderboard from '../Views/Leaderboard'
import Setting from '../Views/Setting'
import DailyRec from '../Views/DailyRec'
import MyPlaylist from '../Views/MyPlaylist'
import FollowedArtists from '../Views/FollowedArtists'
import SubscribedAlbums from '../Views/SubscribedAlbums'
import PlayHistory from '../Views/PlayHistory'
import OneDrive from '../Views/OneDrive'
import WebDAV from '../Views/WebDAV'
import Recommendations from '../Views/Recommendations'
import ListeningArchive from '../Views/ListeningArchive'
import Bilibili from '../Views/Bilibili'
import SongRecognizer from '../Views/SongRecognizer'
import Local from '../Views/FlowHub/Local'
import Online from '../Views/FlowHub/Online'
import Mine from '../Views/FlowHub/Mine'
import Roam from '../Views/Roam'

const pages: Record<NAV_ID_Type, ComponentType> = {
  nav_home: Discovery,
  nav_roam: Roam,
  nav_local: Local,
  nav_online: Online,
  nav_mine: Mine,
  nav_search: Search,
  nav_love: Mylist,
  nav_setting: Setting,
  nav_songlist: SongList,
  nav_top: Leaderboard,
  nav_daily_rec: DailyRec,
  nav_my_playlist: MyPlaylist,
  nav_followed_artists: FollowedArtists,
  nav_subscribed_albums: SubscribedAlbums,
  nav_play_history: PlayHistory,
  nav_onedrive: OneDrive,
  nav_webdav: WebDAV,
  nav_recommendations: Recommendations,
  nav_song_recognizer: SongRecognizer,
  nav_listening: ListeningArchive,
  nav_bilibili: Bilibili,
}

export default () => {
  const id = useNavActiveId()
  // Keep the primary pages mounted so tab switches retain queries and list position.
  // Secondary pages unmount to release network requests, timers and back handlers.
  const [visited, setVisited] = useState<NAV_ID_Type[]>([])
  const persistent = ['nav_home', 'nav_roam', 'nav_online', 'nav_mine', 'nav_search'].includes(id)
  useEffect(() => {
    if (persistent) setVisited((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }, [id, persistent])
  const visiblePages = [...new Set([...visited, id])]
  return (
    <View style={{ flex: 1 }}>
      {visiblePages.map((key) => {
        const Page = pages[key] ?? Discovery
        return (
          <View
            key={key}
            style={{ flex: 1, display: key === id ? 'flex' : 'none' }}
            pointerEvents={key === id ? 'auto' : 'none'}
            importantForAccessibility={key === id ? 'auto' : 'no-hide-descendants'}
          >
            <Page />
          </View>
        )
      })}
    </View>
  )
}
