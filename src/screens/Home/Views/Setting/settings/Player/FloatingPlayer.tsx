import { useState } from 'react'
import { View } from 'react-native'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import SubTitle from '../../components/SubTitle'
import Slider from '../../components/Slider'
import CheckBoxItem from '../../components/CheckBoxItem'

const controls = [
  ['player.floatingPlayerLeftMargin', '左右边距', 0, 48],
  ['player.floatingPlayerBottomMargin', '底部边距', 0, 48],
  ['theme.bottomPlayerBgRadius', '圆角大小', 0, 40],
  ['theme.bottomPlayerBgOpacity', '背景不透明度', 30, 100],
] as const
function SettingSlider({ item }: { item: typeof controls[number] }) {
  const value = useSettingValue(item[0])
  const [preview, setPreview] = useState<number | null>(null)
  return <View style={{ marginVertical: 6 }}>
    <Text>{item[1]}：{preview ?? value}</Text>
    <Slider accessibilityLabel={item[1]} minimumValue={item[2]} maximumValue={item[3]} step={1} value={value}
      onValueChange={setPreview} onSlidingComplete={next => { updateSetting({ [item[0]]: next }); setPreview(null) }} />
  </View>
}
export default function FloatingPlayer() {
  const oldStyle = useSettingValue('player.isOldPlayerStyle')
  return <SubTitle title="悬浮播放器">
    <CheckBoxItem label="使用经典底部播放器" check={oldStyle} onChange={value => updateSetting({ 'player.isOldPlayerStyle': value })} />
    {!oldStyle && controls.map(item => <SettingSlider key={item[0]} item={item} />)}
  </SubTitle>
}
