import { memo } from 'react'

import Section from '../../components/Section'
import CacheDashboard from './CacheDashboard'
import DislikeList from './DislikeList'
import Log from './Log'
import IsShowStartupGreeting from './IsShowStartupGreeting'
import HideNavigationBar from '../Basic/HideNavigationBar'
import { useI18n } from '@/lang'

export default memo(() => {
  const t = useI18n()

  return (
    <Section title={t('setting_other')}>
      <CacheDashboard />
      <HideNavigationBar />
      <IsShowStartupGreeting />
      <DislikeList />
      <Log />
    </Section>
  )
})
