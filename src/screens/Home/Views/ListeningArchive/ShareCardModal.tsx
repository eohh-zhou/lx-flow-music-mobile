import { memo, useRef, useState } from 'react'
import { Modal as RNModal, Share, StyleSheet, TouchableOpacity, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Rect, Stop, Text as SvgText } from 'react-native-svg'
import RNFetchBlob from 'rn-fetch-blob'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useFlowColors } from '@/theme/flow'
import { requestStoragePermission, toast } from '@/utils/tools'
import { formatDurationBrief, type ListeningArchiveSummary } from '@/core/player/listeningArchive'

const truncateSvg = (str: string, max: number) => {
  const s = String(str || '').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

export default memo(
  ({
    visible,
    summary,
    onClose,
  }: {
    visible: boolean
    summary: ListeningArchiveSummary
    onClose: () => void
  }) => {
    const c = useFlowColors()
    const svgRef = useRef<any>(null)
    const [showNames, setShowNames] = useState(true)
    const [saving, setSaving] = useState(false)

    const exportPng = async (): Promise<string | null> => {
      if (!svgRef.current?.toDataURL) return null
      return new Promise((resolve) => {
        svgRef.current.toDataURL(async (base64: string) => {
          try {
            const granted = await requestStoragePermission()
            if (granted === false) {
              toast('未授予存储权限，无法保存图片')
              resolve(null)
              return
            }
            const baseDir = RNFetchBlob.fs.dirs.PictureDir || RNFetchBlob.fs.dirs.DownloadDir
            const dir = `${baseDir}/LX-Flow-Music`
            if (!(await RNFetchBlob.fs.exists(dir))) {
              await RNFetchBlob.fs.mkdir(dir).catch(() => {})
            }
            const fileName = `LXFlow_Report_${summary.period}_${Date.now()}.png`
            const filePath = (await RNFetchBlob.fs.exists(dir)) ? `${dir}/${fileName}` : `${baseDir}/${fileName}`
            await RNFetchBlob.fs.writeFile(filePath, base64, 'base64')
            await RNFetchBlob.fs.scanFile([{ path: filePath, mime: 'image/png' }]).catch(() => {})
            resolve(filePath)
          } catch (err: any) {
            toast(`保存海报失败：${err?.message || '未知错误'}`)
            resolve(null)
          }
        })
      })
    }

    const handleSave = async () => {
      if (saving) return
      setSaving(true)
      const path = await exportPng()
      setSaving(false)
      if (path) toast(`已保存到相册：${path}`, 'long')
    }

    const handleShare = async () => {
      const topTrackText =
        showNames && summary.topTracks[0]
          ? `\n最常单曲：《${summary.topTracks[0].name}》- ${summary.topTracks[0].singer}`
          : ''
      const topArtistText =
        showNames && summary.topArtists[0] ? `\n最常歌手：${summary.topArtists[0].name}` : ''
      const message = `我的 LX Flow Music ${summary.periodLabel}（${summary.dateRangeLabel}）\n累计收听 ${summary.hoursText} 小时 · 活跃 ${summary.activeDays} 天 · 最长连续 ${summary.longestStreak} 天${topTrackText}${topArtistText}`
      await Share.share({ message }).catch(() => {})
    }

    const maxBar = Math.max(1, ...summary.series.map((s) => s.seconds))
    const bars = summary.series.slice(-14)
    const barGap = 4
    const chartW = 288
    const barW = Math.max(6, (chartW - barGap * Math.max(0, bars.length - 1)) / Math.max(1, bars.length))

    return (
      <RNModal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: c.bg, borderColor: c.glassLine }]}>
            <View style={styles.sheetHead}>
              <Text size={16} color={c.text} style={{ fontWeight: '700' }}>
                竖屏听歌海报（9:16）
              </Text>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <Icon name="close" size={14} color={c.muted} />
              </TouchableOpacity>
            </View>

            {/* 9:16 SVG 海报画布 */}
            <View style={styles.previewWrap}>
              <Svg ref={svgRef} width={270} height={480} viewBox="0 0 360 640">
                <Defs>
                  <LinearGradient id="posterBg" x1="0" y1="0" x2="1" y2="1">
                    <Stop offset="0" stopColor="#141824" />
                    <Stop offset="0.55" stopColor="#1E1730" />
                    <Stop offset="1" stopColor="#0E1018" />
                  </LinearGradient>
                  <LinearGradient id="accentGlow" x1="0" y1="0" x2="1" y2="1">
                    <Stop offset="0" stopColor={c.accent} stopOpacity="0.85" />
                    <Stop offset="1" stopColor="#7C5CFF" stopOpacity="0.15" />
                  </LinearGradient>
                </Defs>
                <Rect x="0" y="0" width="360" height="640" rx="28" fill="url(#posterBg)" />
                <Circle cx="300" cy="86" r="110" fill="url(#accentGlow)" opacity="0.28" />
                <Circle cx="52" cy="540" r="120" fill={c.accent} opacity="0.14" />

                <SvgText x="32" y="54" fill="#FFFFFF" fillOpacity="0.68" fontSize="13" fontWeight="600">
                  LX FLOW MUSIC · 听歌档案
                </SvgText>
                <SvgText x="32" y="92" fill="#FFFFFF" fontSize="28" fontWeight="700">
                  {summary.periodLabel}
                </SvgText>
                <SvgText x="32" y="116" fill="#FFFFFF" fillOpacity="0.55" fontSize="12">
                  {summary.dateRangeLabel}
                </SvgText>

                {/* 核心指标卡片 */}
                <Rect x="28" y="138" width="304" height="118" rx="20" fill="#FFFFFF" fillOpacity="0.08" />
                <SvgText x="46" y="168" fill="#FFFFFF" fillOpacity="0.65" fontSize="12">
                  累计收听时长
                </SvgText>
                <SvgText x="46" y="210" fill="#FFFFFF" fontSize="38" fontWeight="700">
                  {summary.hoursText}
                </SvgText>
                <SvgText x="136" y="208" fill="#FFFFFF" fillOpacity="0.72" fontSize="14">
                  小时（{summary.minutesText} 分钟）
                </SvgText>
                <SvgText x="46" y="240" fill="#FFFFFF" fillOpacity="0.75" fontSize="12">
                  活跃 {summary.activeDays} 天 · 连续 {summary.longestStreak} 天 · 听过 {summary.uniqueTracks} 首
                </SvgText>

                {/* 迷你趋势柱状图 */}
                <Rect x="28" y="272" width="304" height="102" rx="18" fill="#FFFFFF" fillOpacity="0.06" />
                <SvgText x="44" y="296" fill="#FFFFFF" fillOpacity="0.65" fontSize="11">
                  收听节奏分布
                </SvgText>
                {bars.map((bar, idx) => {
                  const h = Math.max(4, Math.round((bar.seconds / maxBar) * 52))
                  const x = 36 + idx * (barW + barGap)
                  const y = 358 - h
                  return (
                    <Rect
                      key={bar.key}
                      x={x}
                      y={y}
                      width={barW}
                      height={h}
                      rx={Math.min(4, barW / 2)}
                      fill={bar.seconds > 0 ? c.accent : '#FFFFFF'}
                      fillOpacity={bar.seconds > 0 ? 0.92 : 0.16}
                    />
                  )
                })}

                {/* Top 榜单或隐私隐藏 */}
                <Rect x="28" y="390" width="304" height="176" rx="18" fill="#FFFFFF" fillOpacity="0.07" />
                <SvgText x="44" y="418" fill="#FFFFFF" fillOpacity="0.68" fontSize="12" fontWeight="700">
                  {showNames ? '最常循环的旋律' : '已开启隐私保护'}
                </SvgText>
                {showNames ? (
                  summary.topTracks.length ? (
                    summary.topTracks.slice(0, 3).map((track, idx) => {
                      const baseY = 452 + idx * 38
                      return (
                        <SvgText key={track.id} x="44" y={baseY} fill="#FFFFFF" fontSize="13" fontWeight="600">
                          {`${idx + 1}. ${truncateSvg(track.name, 14)} · ${truncateSvg(track.singer, 8)} (${formatDurationBrief(track.seconds)})`}
                        </SvgText>
                      )
                    })
                  ) : (
                    <SvgText x="44" y="476" fill="#FFFFFF" fillOpacity="0.55" fontSize="13">
                      这个时段还没有收听记录，去听几首歌吧
                    </SvgText>
                  )
                ) : (
                  <SvgText x="44" y="476" fill="#FFFFFF" fillOpacity="0.72" fontSize="13">
                    共沉浸在 {summary.uniqueArtists} 位歌手的 {summary.uniqueTracks} 首音乐里
                  </SvgText>
                )}

                <SvgText x="32" y="606" fill="#FFFFFF" fillOpacity="0.45" fontSize="11">
                  用音乐记录每一个当下 · LX Flow Music
                </SvgText>
              </Svg>
            </View>

            {/* 隐私开关 */}
            <TouchableOpacity
              onPress={() => setShowNames((v) => !v)}
              style={[styles.privacyRow, { backgroundColor: c.glass, borderColor: c.glassLine }]}
            >
              <Text size={13} color={c.text}>
                显示歌曲与歌手名称
              </Text>
              <View
                style={[
                  styles.switchPill,
                  { backgroundColor: showNames ? c.accent : c.line },
                ]}
              >
                <View style={[styles.switchKnob, { alignSelf: showNames ? 'flex-end' : 'flex-start' }]} />
              </View>
            </TouchableOpacity>

            {/* 底部按钮 */}
            <View style={styles.actions}>
              <TouchableOpacity
                disabled={saving}
                onPress={() => {
                  void handleSave()
                }}
                style={[styles.actionBtn, { backgroundColor: c.accent }]}
              >
                <SvgIcon name="share-card" size={16} color={c.onAccent} />
                <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                  {saving ? '正在保存…' : '保存 PNG 到相册'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  void handleShare()
                }}
                style={[styles.actionBtn, { backgroundColor: c.glass, borderColor: c.glassLine, borderWidth: 0.5 }]}
              >
                <Icon name="share" size={15} color={c.text} />
                <Text size={13} color={c.text} style={{ fontWeight: '600' }}>
                  分享文字摘要
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </RNModal>
    )
  }
)

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.68)',
    justifyContent: 'center',
    padding: 18,
  },
  sheet: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closeBtn: {
    padding: 8,
  },
  previewWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  switchPill: {
    width: 42,
    height: 24,
    borderRadius: 12,
    padding: 2,
    justifyContent: 'center',
  },
  switchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
})
