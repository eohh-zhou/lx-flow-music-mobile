import { memo } from 'react'
import { ScrollView, TouchableOpacity, View } from 'react-native'
import { useNavActiveId, useStatusbarHeight } from '@/store/common/hook'
import { useTheme } from '@/store/theme/hook'
import { useFlowColors } from '@/theme/flow'
import { Icon } from '@/components/common/Icon'
import FlowIcon from '@/components/common/FlowIcon'
import { confirmDialog, createStyle, exitApp as backHome } from '@/utils/tools'
import { exitApp, setNavActiveId } from '@/core/common'
import { openSettingSection } from '@/core/flowNavigation'
import Text from '@/components/common/Text'
import { useSettingValue } from '@/store/setting/hook'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'
import type { NAV_ID_Type } from '@/config/constant'

interface DrawerItem {
  id: NAV_ID_Type | 'drawer_downloads'
  label: string
  icon: string
}

const DRAWER_GROUPS: ReadonlyArray<{ title: string; items: readonly DrawerItem[] }> = [
  {
    title: '导航与探索',
    items: [
      { id: 'nav_home', label: '发现', icon: 'home' },
      { id: 'nav_roam', label: '漫游', icon: 'svg:roam' },
      { id: 'nav_online', label: '乐库', icon: 'svg:album-disc' },
      { id: 'nav_mine', label: '我的', icon: 'svg:artist' },
      { id: 'nav_song_recognizer', label: '听歌识曲', icon: 'svg:mic-wave' },
      { id: 'nav_recommendations', label: '为你推荐', icon: 'svg:sparkles' },
      { id: 'nav_daily_rec', label: '每日推荐', icon: 'music_time' },
      { id: 'nav_bilibili', label: 'B 站音乐', icon: 'svg:bilibili' },
    ],
  },
  {
    title: '曲库与云盘',
    items: [
      { id: 'nav_love', label: '我的歌单', icon: 'love' },
      { id: 'nav_local', label: '本地与下载', icon: 'sd-card' },
      { id: 'nav_listening', label: '听歌档案', icon: 'svg:chart' },
      { id: 'nav_play_history', label: '最近播放', icon: 'music_time' },
      { id: 'nav_webdav', label: 'WebDAV 音乐', icon: 'svg:webdav' },
      { id: 'nav_onedrive', label: 'OneDrive 音乐', icon: 'svg:onedrive' },
      { id: 'drawer_downloads', label: '下载管理', icon: 'download-2' },
    ],
  },
]

const DrawerHeader = () => {
  const c = useFlowColors()
  const statusBarHeight = useStatusbarHeight()
  return (
    <View
      style={[
        styles.headerWrap,
        {
          paddingTop: statusBarHeight + 18,
          backgroundColor: c.accent,
        },
      ]}
    >
      <View style={styles.header}>
        <Icon name="logo" color={c.onAccent} rawSize={26} />
        <View style={{ flex: 1 }}>
          <Text size={19} color={c.onAccent} style={{ fontWeight: '700' }}>
            拾音音乐
          </Text>
          <Text size={11} color={c.onAccent} style={{ opacity: 0.85, marginTop: 2 }}>
            多平台曲库 · 听歌识曲 · 云端同步
          </Text>
        </View>
      </View>
    </View>
  )
}

export default memo(() => {
  const theme = useTheme()
  const c = useFlowColors()
  const activeId = useNavActiveId()
  const showBackBtn = useSettingValue('common.showBackBtn')
  const showExitBtn = useSettingValue('common.showExitBtn')

  const handlePress = (id: DrawerItem['id']) => {
    global.app_event.changeMenuVisible(false)
    if (id === 'drawer_downloads') {
      const topId = commonState.componentIds[commonState.componentIds.length - 1]?.id
      if (topId) navigations.pushDownloadManagerScreen(topId)
      return
    }
    setNavActiveId(id)
  }

  const handleOpenSettings = () => {
    global.app_event.changeMenuVisible(false)
    openSettingSection()
  }

  const handleExit = () => {
    void confirmDialog({
      message: global.i18n.t('exit_app_tip'),
      confirmButtonText: global.i18n.t('list_remove_tip_button'),
    }).then((isExit) => {
      if (!isExit) return
      exitApp('Exit Btn')
    })
  }

  return (
    <View style={[styles.container, { backgroundColor: c.dark ? c.surface : theme['c-content-background'] }]}>
      <DrawerHeader />
      <ScrollView style={styles.menus} showsVerticalScrollIndicator={false}>
        <View style={styles.list}>
          {DRAWER_GROUPS.map((group, gIdx) => (
            <View key={group.title} style={gIdx > 0 ? [styles.groupDivider, { borderTopColor: c.line }] : undefined}>
              <Text size={11} color={c.muted} style={styles.groupTitle}>
                {group.title}
              </Text>
              {group.items.map((item) => {
                const active = activeId === item.id
                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.74}
                    accessibilityRole="button"
                    onPress={() => handlePress(item.id)}
                    style={[
                      styles.menuItem,
                      active && { backgroundColor: c.accentSoft },
                    ]}
                  >
                    <View style={styles.iconContent}>
                      <FlowIcon name={item.icon} size={19} color={active ? c.accent : c.muted} />
                    </View>
                    <Text
                      size={14}
                      color={active ? c.accent : c.text}
                      style={[styles.text, active && { fontWeight: '700' }]}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          ))}
        </View>
      </ScrollView>

      <View style={[styles.footer, { borderTopColor: c.line }]}>
        <TouchableOpacity
          activeOpacity={0.75}
          accessibilityRole="button"
          onPress={handleOpenSettings}
          style={styles.footerMainBtn}
        >
          <Icon name="setting" rawSize={19} color={c.text} />
          <Text size={14} color={c.text} style={{ fontWeight: '600' }}>
            软件设置
          </Text>
        </TouchableOpacity>
        {global.lx.isCarMode && showBackBtn ? (
          <TouchableOpacity style={styles.footerIconBtn} onPress={() => backHome()}>
            <Icon name="home" rawSize={20} color={c.muted} />
          </TouchableOpacity>
        ) : null}
        {global.lx.isCarMode && showExitBtn ? (
          <TouchableOpacity style={styles.footerIconBtn} onPress={handleExit}>
            <Icon name="exit2" rawSize={20} color={c.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
})

const styles = createStyle({
  container: {
    flex: 1,
  },
  headerWrap: {
    paddingBottom: 20,
    paddingHorizontal: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  menus: {
    flex: 1,
  },
  list: {
    paddingVertical: 10,
  },
  groupDivider: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 0.5,
  },
  groupTitle: {
    paddingHorizontal: 22,
    paddingVertical: 6,
    fontWeight: '600',
  },
  menuItem: {
    flexDirection: 'row',
    paddingVertical: 12,
    paddingHorizontal: 22,
    marginHorizontal: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  iconContent: {
    width: 24,
    alignItems: 'center',
  },
  text: {
    paddingLeft: 14,
  },
  footer: {
    borderTopWidth: 0.5,
    paddingVertical: 10,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerMainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  footerIconBtn: {
    padding: 8,
  },
})
