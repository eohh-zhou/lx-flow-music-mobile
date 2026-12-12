import { StyleSheet, View } from 'react-native'
import Content from './Content'
import BottomNav from './BottomNav'
import PlayerBar from '@/components/player/PlayerBar'
import { useNavActiveId } from '@/store/common/hook'
import { useFlowColors } from '@/theme/flow'

export default ({ componentId }: { componentId: string }) => {
  const id = useNavActiveId()
  const c = useFlowColors()
  const showPlayer = id !== 'nav_setting' && id !== 'nav_roam'
  const dockBg =
    id === 'nav_roam'
      ? '#090A0F'
      : id === 'nav_mine'
        ? (c.dark ? c.surface : '#FFFFFF')
        : 'transparent'

  return (
    <View style={{ flex: 1 }}>
      <Content />
      <View style={[styles.dock, { backgroundColor: dockBg }]}>
        {showPlayer ? (
          <View style={styles.playerWrap}>
            <PlayerBar componentId={componentId} isHome />
          </View>
        ) : null}
        <BottomNav />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  dock: {
    width: '100%',
  },
  playerWrap: {
    paddingTop: 6,
  },
})
