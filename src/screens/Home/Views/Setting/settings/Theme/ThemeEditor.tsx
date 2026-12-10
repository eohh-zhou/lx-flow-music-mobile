import { useState } from 'react'
import { Alert, Share, Switch, TextInput, View } from 'react-native'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { getAllThemes, getTheme, saveTheme } from '@/theme/themes'
import { createThemeColors } from '@/theme/themes/utils'
import { applyTheme } from '@/core/theme'
import { updateSetting } from '@/core/common'
import { uuid } from '@/core/cloudSync/platform'
import SubTitle from '../../components/SubTitle'
import Button from '../../components/Button'

const rgb = (hex: string) => {
  if (!/^#[a-f\d]{6}$/i.test(hex)) throw Error('颜色请填写 # 加六位十六进制值，例如 #7C5CFC。')
  return `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
}
export default function ThemeEditor() {
  const theme = useTheme()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('我的主题')
  const [primary, setPrimary] = useState('#7C5CFC')
  const [font, setFont] = useState('#222222')
  const [dark, setDark] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const fieldStyle = { color: theme['c-font'], backgroundColor: theme['c-primary-input-background'], padding: 12, borderRadius: 10 }
  async function save(imported?: any) {
    setBusy(true)
    try {
      const base = await getTheme()
      if (!base) throw Error('无法读取当前主题。')
      const nextName = String(imported?.name ?? name).trim()
      if (!nextName || nextName.length > 60) throw Error('主题名称应为 1–60 个字符。')
      const isDark = imported ? imported.dark === true : dark
      const colors = createThemeColors(rgb(imported?.primary ?? primary), rgb(imported?.font ?? font), isDark)
      const next = { ...JSON.parse(JSON.stringify(base)), id: 'flow-' + uuid(), name: nextName, isCustom: true, isDark,
        config: { themeColors: colors, extInfo: { ...base.config.extInfo, 'bg-image': '', 'c-app-background': isDark ? '#16151C' : '#FAF9FD', 'c-main-background': isDark ? '#201E28' : '#FFFFFF' } },
      } as LX.Theme
      await getAllThemes(); await saveTheme(next)
      updateSetting({ 'theme.id': next.id }); applyTheme(next)
      setOpen(false)
    } catch (error: any) { Alert.alert('主题未保存', error.message) }
    finally { setBusy(false) }
  }
  return <SubTitle title="编辑与分享主题">
    <View style={{ gap: 10 }}>
      <Button onPress={() => setOpen(!open)}>自定义主题</Button>
      {open && <>
        <TextInput accessibilityLabel="主题名称" value={name} onChangeText={setName} style={fieldStyle} />
        <Text>主题颜色</Text><TextInput accessibilityLabel="主题颜色" value={primary} onChangeText={setPrimary} autoCapitalize="none" style={fieldStyle} />
        <Text>文字颜色</Text><TextInput accessibilityLabel="文字颜色" value={font} onChangeText={setFont} autoCapitalize="none" style={fieldStyle} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text>深色主题</Text><Switch value={dark} onValueChange={value => { setDark(value); setFont(value ? '#EAE8F2' : '#222222') }} /></View>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button disabled={busy} onPress={() => { void save() }}>保存并应用</Button>
          <Button onPress={() => { try { rgb(primary); rgb(font); void Share.share({ title: 'LX Flow 主题', message: JSON.stringify({ protocol: 'lx-flow-theme', version: 1, name, primary, font, dark }, null, 2) }) } catch (error: any) { Alert.alert('颜色格式错误', error.message) } }}>分享这套配色</Button>
        </View>
        <TextInput accessibilityLabel="导入主题 JSON" placeholder="粘贴 LX Flow 主题配置" placeholderTextColor={theme['c-font-label']} multiline value={input} onChangeText={setInput} maxLength={10000} style={[fieldStyle, { minHeight: 100 }]} />
        <Button disabled={busy || !input.trim()} onPress={() => {
          try { const data = JSON.parse(input); if (data.protocol !== 'lx-flow-theme' || data.version !== 1) throw Error('请选择 LX Flow v1 主题配置。'); void save(data) }
          catch (error: any) { Alert.alert('无法导入', error.message) }
        }}>导入并应用</Button>
      </>}
    </View>
  </SubTitle>
}
