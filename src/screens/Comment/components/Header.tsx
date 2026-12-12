import { memo } from 'react'
import { View, TouchableOpacity } from 'react-native'

import { Icon } from '@/components/common/Icon'
import { pop } from '@/navigation'
import StatusBar from '@/components/common/StatusBar'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import Text from '@/components/common/Text'
import { COMPONENT_IDS, HEADER_HEIGHT as _HEADER_HEIGHT } from '@/config/constant'
import { scaleSizeH } from '@/utils/pixelRatio'
import commonState from '@/store/common/state'
import { useStatusbarHeight } from '@/store/common/hook'

const HEADER_HEIGHT = scaleSizeH(_HEADER_HEIGHT)

export default memo(({ componentId, musicInfo }: { componentId?: string; musicInfo: LX.Music.MusicInfo | null }) => {
  const t = useI18n()
  const statusBarHeight = useStatusbarHeight()

  const back = () => {
    const targetId =
      componentId ||
      commonState.componentIds.find((item) => item.name === COMPONENT_IDS.comment)?.id ||
      commonState.componentIds[commonState.componentIds.length - 1]?.id
    if (targetId) void pop(targetId)
  }

  return (
    <View style={{ height: HEADER_HEIGHT + statusBarHeight, paddingTop: statusBarHeight }}>
      <StatusBar />
      <View style={{ ...styles.container }}>
        <TouchableOpacity
          onPress={back}
          accessibilityRole="button"
          accessibilityLabel="返回"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={{ ...styles.button, width: Math.max(44, HEADER_HEIGHT) }}
        >
          <Icon name="chevron-left" size={18} />
        </TouchableOpacity>
        <Text numberOfLines={1} size={16} style={styles.title}>
          {musicInfo ? t('comment_title', { name: musicInfo.name, singer: musicInfo.singer }) : '评论'}
        </Text>
      </View>
    </View>
  )
})

const styles = createStyle({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingRight: 44,
  },
  button: {
    minWidth: 44,
    minHeight: 44,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    flex: 1,
    textAlign: 'center',
  },
  icon: {
    paddingLeft: 4,
    paddingRight: 4,
  },
})
