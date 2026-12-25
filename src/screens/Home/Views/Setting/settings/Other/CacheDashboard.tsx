import { memo, useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import SubTitle from '../../components/SubTitle'
import Text from '@/components/common/Text'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useFlowColors } from '@/theme/flow'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { sizeFormate } from '@/utils'
import {
  confirmDialog,
  resetIgnoringBatteryOptimizationCheck,
  resetNotificationPermissionCheck,
  toast,
} from '@/utils/tools'
import {
  clearCacheCategory,
  inspectCacheBreakdown,
  type CacheBreakdown,
  type CacheCategory,
} from '@/core/cacheManager'

const AUDIO_CAP_OPTIONS = [
  { label: '禁用', value: '0' },
  { label: '256 MB', value: '256' },
  { label: '512 MB', value: '512' },
  { label: '1 GB', value: '1024' },
  { label: '2 GB', value: '2048' },
  { label: '4 GB', value: '4096' },
] as const

export default memo(() => {
  const c = useFlowColors()
  const currentCap = String(useSettingValue('player.cacheSize') ?? '1024')
  const [breakdown, setBreakdown] = useState<CacheBreakdown | null>(null)
  const [busyKey, setBusyKey] = useState<CacheCategory | null>(null)

  const refresh = useCallback(async () => {
    const info = await inspectCacheBreakdown()
    setBreakdown(info)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleClear = async (category: CacheCategory, label: string) => {
    if (busyKey) return
    if (category === 'all') {
      const ok = await confirmDialog({
        title: '一键清理全部缓存',
        message: '将清理应用图片、音频流、播放链接、歌词、换源匹配与推荐缓存。不会影响你的歌单、已下载音乐、平台账号与听歌记录。',
        confirmButtonText: '确认清理',
      })
      if (!ok) return
    }
    setBusyKey(category)
    try {
      await clearCacheCategory(category, breakdown ?? undefined)
      if (category === 'all') {
        await Promise.all([
          resetNotificationPermissionCheck().catch(() => {}),
          resetIgnoringBatteryOptimizationCheck().catch(() => {}),
        ])
      }
      toast(`${label}已清理完成`)
    } catch {
      toast(`${label}清理失败，请重试`)
    } finally {
      await refresh()
      setBusyKey(null)
    }
  }

  const handleCapSelect = (val: string) => {
    updateSetting({ 'player.cacheSize': val })
    toast('音频缓存上限已更新，重启应用后生效')
  }

  return (
    <SubTitle title="缓存与存储策略">
      <View style={[styles.card, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <View style={styles.summaryRow}>
          <View>
            <Text size={11} color={c.muted}>
              可释放缓存总占用
            </Text>
            <Text size={24} color={c.text} style={{ fontWeight: '700', fontVariant: ['tabular-nums'], marginTop: 2 }}>
              {breakdown ? sizeFormate(breakdown.totalBytes) : '统计中…'}
            </Text>
          </View>
          <TouchableOpacity
            disabled={!!busyKey || !breakdown}
            onPress={() => {
              void handleClear('all', '全部缓存')
            }}
            style={[styles.cleanAllBtn, { backgroundColor: c.accent, opacity: busyKey ? 0.65 : 1 }]}
          >
            {busyKey === 'all' ? (
              <ActivityIndicator size="small" color={c.onAccent} />
            ) : (
              <SvgIcon name="trash" size={14} color={c.onAccent} />
            )}
            <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
              一键清理
            </Text>
          </TouchableOpacity>
        </View>

        <Text size={11} color={c.muted} style={{ lineHeight: 16 }}>
          安全保护：清理仅针对可重建缓存，不会删除本地歌单、下载歌曲、平台 Cookie、听歌档案与 AI 配置。
        </Text>

        {/* 音频缓存上限策略 */}
        <View style={[styles.capSection, { borderTopColor: c.line }]}>
          <Text size={12} color={c.text} style={{ fontWeight: '600', marginBottom: 8 }}>
            音频缓存空间上限（重启生效）
          </Text>
          <View style={styles.capRow}>
            {AUDIO_CAP_OPTIONS.map((opt) => {
              const active = currentCap === opt.value
              return (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => handleCapSelect(opt.value)}
                  style={[
                    styles.capChip,
                    {
                      backgroundColor: active ? c.accentSoft : c.card,
                      borderColor: active ? c.accent : c.line,
                    },
                  ]}
                >
                  <Text size={11} color={active ? c.accent : c.muted} style={{ fontWeight: active ? '700' : '500' }}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </View>

        {/* 分项明细 */}
        <View style={[styles.listBlock, { borderTopColor: c.line }]}>
          {([
            {
              key: 'audio' as CacheCategory,
              title: '在线音频缓存（自动离线保底）',
              detail: breakdown
                ? `${sizeFormate(breakdown.audioBytes)}${breakdown.audioCacheTrackCount > 0 ? ` · 已索引 ${breakdown.audioCacheTrackCount} 首` : ''}`
                : '…',
            },
            {
              key: 'app' as CacheCategory,
              title: '图片与网络缓存',
              detail: breakdown ? sizeFormate(breakdown.appBytes) : '…',
            },
            {
              key: 'musicUrl' as CacheCategory,
              title: '播放直链缓存',
              detail: breakdown ? `${breakdown.musicUrlCount} 条记录` : '…',
            },
            {
              key: 'lyric' as CacheCategory,
              title: '歌词缓存',
              detail: breakdown ? `${breakdown.lyricCount} 首` : '…',
            },
            {
              key: 'otherSource' as CacheCategory,
              title: '跨源换源匹配',
              detail: breakdown ? `${breakdown.otherSourceCount} 条` : '…',
            },
            {
              key: 'recommendation' as CacheCategory,
              title: '为你推荐缓存',
              detail: breakdown
                ? `${breakdown.recommendationCount} 首 · ${sizeFormate(breakdown.recommendationBytes)}`
                : '…',
            },
          ]).map((row, idx) => (
            <View
              key={row.key}
              style={[styles.itemRow, { borderTopColor: idx === 0 ? 'transparent' : c.line }]}
            >
              <View style={{ flex: 1 }}>
                <Text size={13} color={c.text} style={{ fontWeight: '600' }}>
                  {row.title}
                </Text>
                <Text size={11} color={c.muted} style={{ marginTop: 2 }}>
                  {row.detail}
                </Text>
              </View>
              <TouchableOpacity
                disabled={!!busyKey}
                onPress={() => {
                  void handleClear(row.key, row.title)
                }}
                style={[styles.clearItemBtn, { backgroundColor: c.card, borderColor: c.line }]}
              >
                <Text size={11} color={c.accent} style={{ fontWeight: '600' }}>
                  {busyKey === row.key ? '清理中…' : '清理'}
                </Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      </View>
    </SubTitle>
  )
})

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 12,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  cleanAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
  },
  capSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
  capRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  capChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
  },
  listBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 4,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  clearItemBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
