import { memo, useRef, useState } from 'react'
import { Modal as RNModal, Share, StyleSheet, TouchableOpacity, View } from 'react-native'
import Svg, { Circle, Defs, Line, LinearGradient, Rect, Stop, Text as SvgText } from 'react-native-svg'
import RNFetchBlob from 'rn-fetch-blob'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useFlowColors } from '@/theme/flow'
import { requestStoragePermission, toast } from '@/utils/tools'
import type { AnnualReportData } from '@/core/player/annualReport'

const trunc = (str: string, max: number) => {
  const s = String(str || '').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

export default memo(
  ({
    visible,
    data,
    onClose,
  }: {
    visible: boolean
    data: AnnualReportData
    onClose: () => void
  }) => {
    const c = useFlowColors()
    const svgRef = useRef<any>(null)
    const [showNames, setShowNames] = useState(true)
    const [saving, setSaving] = useState(false)

    const p = data.personality
    const topTrack = data.topTracks[0]
    const topArtist = data.topArtists[0]
    const topAchievement = data.achievements[0]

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
            const fileName = `Shiyin_Annual_${data.year}_${Date.now()}.png`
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

    const handleShareText = async () => {
      const songLine = showNames && topTrack ? `\n年度歌曲：《${topTrack.name}》- ${topTrack.singer}` : ''
      const artistLine = showNames && topArtist ? `\n年度歌手：${topArtist.name}` : ''
      const msg = `我的拾音音乐 ${data.year} 年度听歌报告\n年度音乐人格：${p.code}-${p.title}（${p.soulColorName}）\n累计收听 ${data.totalMinutes} 分钟（${data.totalHoursText} 小时） · 听过 ${data.uniqueTracks} 首歌 · 活跃 ${data.activeDays} 天${songLine}${artistLine}`
      await Share.share({ message: msg }).catch(() => {})
    }

    return (
      <RNModal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: c.bg, borderColor: c.glassLine }]}>
            <View style={styles.head}>
              <Text size={16} color={c.text} style={{ fontWeight: '700' }}>
                {data.year} 年度音乐人格海报（9:16）
              </Text>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Icon name="close" size={14} color={c.muted} />
              </TouchableOpacity>
            </View>

            <View style={styles.previewWrap}>
              <Svg ref={svgRef} width={270} height={480} viewBox="0 0 360 640">
                <Defs>
                  <LinearGradient id="annualBg" x1="0" y1="0" x2="1" y2="1">
                    <Stop offset="0" stopColor="#F4EEFF" />
                    <Stop offset="0.5" stopColor="#FDF1F6" />
                    <Stop offset="1" stopColor="#FFF0E3" />
                  </LinearGradient>
                  <LinearGradient id="coralCard" x1="0" y1="0" x2="1" y2="1">
                    <Stop offset="0" stopColor="#FFA56C" />
                    <Stop offset="0.4" stopColor="#FA7846" />
                    <Stop offset="0.82" stopColor="#F05936" />
                    <Stop offset="1" stopColor="#FF9A68" />
                  </LinearGradient>
                </Defs>

                <Rect x="0" y="0" width="360" height="640" rx="26" fill="url(#annualBg)" />
                <Circle cx="52" cy="70" r="90" fill="#BBA4FF" opacity="0.22" />
                <Circle cx="320" cy="560" r="105" fill="#FF9E7D" opacity="0.24" />

                <SvgText x="24" y="38" fill="#2A2238" fontSize="13" fontWeight="700">
                  你的 {data.year} 年度音乐人格
                </SvgText>
                <SvgText x="24" y="54" fill="#827799" fontSize="9" fontWeight="600">
                  拾音音乐 · ANNUAL MUSIC REPORT
                </SvgText>

                {/* Main warm coral card */}
                <Rect x="20" y="68" width="320" height="516" rx="22" fill="url(#coralCard)" />
                <Circle cx="298" cy="112" r="78" fill="#FFF2DC" opacity="0.18" />

                {/* Soul color pill */}
                <Rect x="252" y="82" width="74" height="20" rx="10" fill="#FFFFFF" fillOpacity="0.26" />
                <SvgText x="289" y="95" fill="#FFFFFF" fontSize="9.5" fontWeight="700" textAnchor="middle">
                  {trunc(p.soulColorName, 5)}
                </SvgText>

                {/* MBTI Title */}
                <SvgText x="38" y="128" fill="#1F1620" fontSize="28" fontWeight="800">
                  {trunc(`${p.code}-${p.title}`, 12)}
                </SvgText>
                <SvgText x="38" y="150" fill="#1F1620" fillOpacity="0.8" fontSize="10.5" fontWeight="600">
                  {trunc(p.tagline, 24)}
                </SvgText>

                {/* Three Dimensions */}
                {p.dimensions.map((d, idx) => {
                  const dx = 38 + idx * 96
                  return (
                    <SvgText key={d.label} x={dx} y="178" fill="#FFFFFF" fontSize="10" fontWeight="700">
                      {`${d.percent}% ${d.label}`}
                    </SvgText>
                  )
                })}
                <Line x1="38" y1="194" x2="322" y2="194" stroke="#FFFFFF" strokeOpacity="0.3" strokeWidth="1" />

                {/* 2x2 Key Metrics + Vinyl Disc */}
                <SvgText x="38" y="216" fill="#1F1620" fillOpacity="0.72" fontSize="9.5">
                  音乐年龄
                </SvgText>
                <SvgText x="38" y="236" fill="#1F1620" fontSize="17" fontWeight="800">
                  {`${p.musicAge} 岁`}
                </SvgText>

                <SvgText x="132" y="216" fill="#1F1620" fillOpacity="0.72" fontSize="9.5">
                  听歌时长
                </SvgText>
                <SvgText x="132" y="236" fill="#1F1620" fontSize="17" fontWeight="800">
                  {`${data.totalMinutes} 分钟`}
                </SvgText>

                <SvgText x="38" y="266" fill="#1F1620" fillOpacity="0.72" fontSize="9.5">
                  听歌首数
                </SvgText>
                <SvgText x="38" y="286" fill="#1F1620" fontSize="17" fontWeight="800">
                  {`${data.uniqueTracks} 首`}
                </SvgText>

                <SvgText x="132" y="266" fill="#1F1620" fillOpacity="0.72" fontSize="9.5">
                  活跃天数
                </SvgText>
                <SvgText x="132" y="286" fill="#1F1620" fontSize="17" fontWeight="800">
                  {`${data.activeDays} 天`}
                </SvgText>

                {/* Vinyl record graphic */}
                <Circle cx="280" cy="252" r="42" fill="#1C1824" />
                <Circle cx="280" cy="252" r="34" fill="none" stroke="#FFFFFF" strokeOpacity="0.15" strokeWidth="1" />
                <Circle cx="280" cy="252" r="26" fill="none" stroke="#FFFFFF" strokeOpacity="0.15" strokeWidth="1" />
                <Circle cx="280" cy="252" r="16" fill={p.soulColorHex} />
                <Circle cx="280" cy="252" r="4.5" fill="#FFF5EE" />

                <Line x1="38" y1="312" x2="322" y2="312" stroke="#FFFFFF" strokeOpacity="0.3" strokeWidth="1" />

                {/* Annual Track */}
                <SvgText x="38" y="334" fill="#FFFFFF" fillOpacity="0.86" fontSize="10">
                  年度歌曲
                </SvgText>
                <SvgText x="38" y="362" fill="#FFFFFF" fontSize="22" fontWeight="800">
                  {showNames && topTrack ? trunc(topTrack.name, 13) : `累计沉浸 ${data.totalHoursText} 小时`}
                </SvgText>
                {showNames && topTrack ? (
                  <SvgText x="38" y="382" fill="#FFFFFF" fillOpacity="0.85" fontSize="10.5">
                    {trunc(`${topTrack.singer} · 循环 ${topTrack.plays} 遍`, 26)}
                  </SvgText>
                ) : null}

                <Line x1="38" y1="402" x2="322" y2="402" stroke="#FFFFFF" strokeOpacity="0.26" strokeWidth="1" />

                {/* Annual Artist */}
                <SvgText x="38" y="424" fill="#FFFFFF" fillOpacity="0.86" fontSize="10">
                  年度歌手
                </SvgText>
                <SvgText x="38" y="452" fill="#FFFFFF" fontSize="22" fontWeight="800">
                  {showNames && topArtist ? trunc(topArtist.name, 13) : `共遇见 ${data.uniqueArtists} 位声音挚友`}
                </SvgText>
                {showNames && topArtist ? (
                  <SvgText x="38" y="472" fill="#FFFFFF" fillOpacity="0.85" fontSize="10.5">
                    {`陪伴 ${Math.max(1, Math.round(topArtist.seconds / 60))} 分钟 · ${topArtist.trackCount} 首作品`}
                  </SvgText>
                ) : null}

                <Line x1="38" y1="490" x2="322" y2="490" stroke="#FFFFFF" strokeOpacity="0.26" strokeWidth="1" />

                {/* Active Time & Keywords & Achievement */}
                <SvgText x="38" y="510" fill="#1F1620" fillOpacity="0.72" fontSize="9.5">
                  活跃时间 · 年度关键词
                </SvgText>
                <SvgText x="38" y="532" fill="#1F1620" fontSize="14.5" fontWeight="800">
                  {`${data.peakPeriodName} · ${data.peakHourRange}`}
                </SvgText>
                <SvgText x="38" y="554" fill="#FFFFFF" fontSize="10.5" fontWeight="700">
                  {data.keywords
                    .slice(0, 4)
                    .map((k) => `#${k.word}`)
                    .join('  ')}
                </SvgText>
                {topAchievement ? (
                  <SvgText x="38" y="574" fill="#FFFFFF" fillOpacity="0.92" fontSize="10">
                    {trunc(`★ 解锁「${topAchievement.title}」· ${topAchievement.metric}`, 30)}
                  </SvgText>
                ) : null}

                {/* Footer */}
                <SvgText x="24" y="610" fill="#7D7294" fontSize="9.5" fontWeight="600">
                  {`最长连续 ${data.longestStreak} 天 · 最爱 ${data.dominantSeason.label}季 · 拾音音乐`}
                </SvgText>
              </Svg>
            </View>

            <TouchableOpacity
              onPress={() => setShowNames((v) => !v)}
              style={[styles.privacyRow, { backgroundColor: c.glass, borderColor: c.glassLine }]}
            >
              <Text size={13} color={c.text}>
                显示歌曲与歌手名称
              </Text>
              <View style={[styles.switchPill, { backgroundColor: showNames ? c.accent : c.line }]}>
                <View style={[styles.switchKnob, { alignSelf: showNames ? 'flex-end' : 'flex-start' }]} />
              </View>
            </TouchableOpacity>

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
                  void handleShareText()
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
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 18,
  },
  sheet: {
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  closeBtn: {
    padding: 6,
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
