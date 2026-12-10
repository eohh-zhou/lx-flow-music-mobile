import { View } from 'react-native'
import Content from './Content'
import BottomNav from './BottomNav'
import PlayerBar from '@/components/player/PlayerBar'
import { useNavActiveId } from '@/store/common/hook'

export default ({ componentId }: { componentId: string }) => {
  const id = useNavActiveId()
  return <View style={{ flex: 1 }}>
    <Content />
    {id !== 'nav_setting' && <PlayerBar componentId={componentId} isHome />}
    <BottomNav />
  </View>
}
