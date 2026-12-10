import { memo } from 'react'
import { View, TouchableOpacity } from 'react-native'

import Section from '../components/Section'

import { createStyle, openUrl } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import Text from '@/components/common/Text'

export default memo(() => {
  const theme = useTheme()
  const t = useI18n()
  const openHomePage = () => {
    void openUrl('https://github.com/souvenp/lx-netease-music-mobile#readme')
  }

  const textLinkStyle = {
    ...styles.text,
    textDecorationLine: 'underline',
    color: theme['c-primary-font'],
  } as const

  return (
    <Section title={t('setting_about')}>
      <View style={styles.part}>
        <Text style={styles.text}>LX Flow Music 安卓版，基于 LX Music、LX-N Music 与 LX-X Music 的公开源码继续开发。</Text>
      </View>
      <View style={styles.part}>
        <Text style={styles.text}>感谢原项目作者和贡献者。源码保留上游 Apache-2.0 许可证与版权声明。</Text>
      </View>
      <TouchableOpacity onPress={() => openUrl('https://github.com/eohh-zhou/lx-flow-music-mobile')}>
        <Text style={textLinkStyle}>LX Flow Music 安卓版 GitHub 开源仓库</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => openUrl('https://github.com/eohh-zhou/lx-flow-music-desktop')}>
        <Text style={textLinkStyle}>LX Flow Music 桌面版 GitHub 开源仓库</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => openUrl('https://github.com/WalnutBai/lx-lxwalnut-music-mobile')}>
        <Text style={textLinkStyle}>LX-X Music 上游项目</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={openHomePage}>
        <Text style={textLinkStyle}>LX-N Music 上游项目</Text>
      </TouchableOpacity>
    </Section>
  )
})

const styles = createStyle({
  part: {
    marginLeft: 15,
    marginRight: 15,
    marginBottom: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  text: {
    fontSize: 14,
    textAlignVertical: 'bottom',
  },
  boldText: {
    fontSize: 14,
    fontWeight: 'bold',
    textAlignVertical: 'bottom',
  },
  throughText: {
    fontSize: 14,
    textDecorationLine: 'line-through',
    textAlignVertical: 'bottom',
  },
  btn: {
    flexDirection: 'row',
  },
})
