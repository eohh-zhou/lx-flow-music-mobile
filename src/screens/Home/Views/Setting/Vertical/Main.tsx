import { memo } from 'react'
import { ScrollView } from 'react-native'

import Basic from '../settings/Basic'
import Services from '../settings/Services'
import Player from '../settings/Player'
import LyricDesktop from '../settings/LyricDesktop'
import List from '../settings/List'
import Sync from '../settings/Sync'
import Download from '../settings/Download'
import Backup from '../settings/Backup'
import Other from '../settings/Other'
import Version from '../settings/Version'
import About from '../settings/About'
import { createStyle } from '@/utils/tools'
import { SETTING_SCREENS, type SettingScreenIds } from '../Main'

const styles = createStyle({
  content: {
    paddingLeft: 15,
    paddingRight: 15,
    paddingTop: 15,
    paddingBottom: 15,
    flex: 0,
    backgroundColor: 'transparent',
  },
})

const ListItem = memo(
  ({ id }: { id: SettingScreenIds }) => {
    switch (id) {
      case 'services':
        return <Services />
      case 'player':
        return <Player />
      case 'lyric_desktop':
        return <LyricDesktop />
      case 'list':
        return <List />
      case 'download':
        return <Download />
      case 'sync':
        return <Sync />
      case 'backup':
        return <Backup />
      case 'other':
        return <Other />
      case 'version':
        return <Version />
      case 'about':
        return <About />
      case 'basic':
        return <Basic />
    }
  },
  () => true
)

export default ({ ids = SETTING_SCREENS }: { ids?: readonly SettingScreenIds[] }) => {
  return (
    <ScrollView keyboardShouldPersistTaps={'always'} contentContainerStyle={styles.content}>
      {ids.map(id => <ListItem id={id} key={id} />)}
    </ScrollView>
  )
}
