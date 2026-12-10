import { memo, useMemo } from 'react'
import { View } from 'react-native'
import Section from '../components/Section'
import Button from '../components/Button'
import IsAutoCheckUpdate from './Version/IsAutoCheckUpdate'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { useVersionInfo } from '@/store/version/hook'
import { checkUpdate, showModal } from '@/core/version'
import { RELEASES_URL } from '@/utils/version'
import { createStyle, openUrl } from '@/utils/tools'

export default memo(() => {
  const t = useI18n()
  const theme = useTheme()
  const versionInfo = useVersionInfo()

  const statusText = useMemo(() => {
    if (versionInfo.status === 'checking') return t('version_tip_checking')
    if (versionInfo.status === 'downloading') return t('version_title_new')
    if (versionInfo.status === 'downloaded') return t('version_tip_downloaded')
    if (versionInfo.isUnknown) return t('version_tip_unknown')
    if (versionInfo.isLatest && versionInfo.newVersion?.version) return t('version_tip_latest')
    if (versionInfo.newVersion?.version && versionInfo.newVersion.version !== '0.0.0') {
      return `${t('version_label_latest_ver')}v${versionInfo.newVersion.version}`
    }
    return '点击下方按钮检查 GitHub 最新版本并直接在应用内下载安装。'
  }, [t, versionInfo])

  const isBusy = versionInfo.status === 'checking'
  const showOpenModalBtn = versionInfo.status === 'downloading' || versionInfo.status === 'downloaded'

  const handleCheck = () => {
    if (showOpenModalBtn) {
      showModal()
      return
    }
    void checkUpdate(false, true)
  }

  return (
    <Section title={t('setting_version')}>
      <View style={styles.content}>
        <Text size={15}>LX Flow Music · v{process.versions.app}</Text>
        <Text size={13} color={theme['c-font-label']} style={styles.status}>
          {statusText}
        </Text>
      </View>

      <IsAutoCheckUpdate />

      <View style={styles.btnRow}>
        <Button disabled={isBusy} onPress={handleCheck}>
          {showOpenModalBtn ? t('setting_version_show_ver_modal') : t('version_btn_check_update')}
        </Button>
        <Button onPress={() => { void openUrl(RELEASES_URL) }}>
          GitHub Releases
        </Button>
      </View>
    </Section>
  )
})

const styles = createStyle({
  content: {
    paddingLeft: 25,
    paddingRight: 15,
    marginBottom: 8,
  },
  status: {
    marginTop: 6,
    lineHeight: 20,
  },
  btnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingLeft: 25,
    marginTop: 10,
  },
})
