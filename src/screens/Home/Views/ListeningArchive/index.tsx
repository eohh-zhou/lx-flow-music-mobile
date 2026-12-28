import { memo, useEffect, useMemo, useState } from 'react'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Rect, Stop, Text as SvgText } from 'react-native-svg'
import Text from '@/components/common/Text'
import { SvgIcon } from '@/components/common/SvgIcon'
import { Icon } from '@/components/common/Icon'
import { useFlowColors } from '@/theme/flow'
import { setNavActiveId } from '@/core/common'
import { getListeningStats, onListeningStats } from '@/core/player/listeningStats'
import {
  buildListeningArchive,
  formatDurationBrief,
  type ArchivePeriod,
} from '@/core/player/listeningArchive'
import { getAvailableAnnualYears } from '@/core/player/annualReport'
import ShareCardModal from './ShareCardModal'
import AnnualReportModal from './AnnualReportModal'

const PERIODS: Array<{ id: ArchivePeriod; label: string }> = [
  { id: 'week', label: '近 7 天' },
  { id: 'month', label: '本月' },
  { id: 'year', label: '本年' },
]

export default memo(() => {
  const c = useFlowColors()
  const [period, setPeriod] = useState<ArchivePeriod>('month')
  const [tick, setTick] = useState(0)
  const [shareVisible, setShareVisible] = useState(false)
  const [annualVisible, setAnnualVisible] = useState(false)
  const [annualYear, setAnnualYear] = useState(() => String(new Date().getFullYear()))

  useEffect(() => onListeningStats(() => setTick((t) => t + 1)), [])

  const ledger = useMemo(() => getListeningStats(), [tick])
  const availableYears = useMemo(() => getAvailableAnnualYears(ledger), [ledger])
  useEffect(() => {
    if (availableYears.length && !availableYears.includes(annualYear)) {
      setAnnualYear(availableYears[0])
    }
  }, [availableYears, annualYear])

  const summary = useMemo(() => buildListeningArchive(ledger, period), [ledger, period])
  const maxSeconds = Math.max(1, ...summary.series.map((p) => p.seconds))

  const jumpSearch = (keyword: string) => {
    const q = keyword.trim()
    if (!q) return
    setNavActiveId('nav_search')
    setTimeout(() => {
      global.app_event.triggerSearch(q)
    }, 120)
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.page}>
        {/* 周期切换 + 分享海报 */}
        <View style={styles.topRow}>
          <View style={[styles.segment, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
            {PERIODS.map((p) => {
              const active = period === p.id
              return (
                <TouchableOpacity
                  key={p.id}
                  onPress={() => setPeriod(p.id)}
                  style={[styles.segBtn, active && { backgroundColor: c.accent }]}
                >
                  <Text size={12} color={active ? c.onAccent : c.muted} style={{ fontWeight: active ? '700' : '600' }}>
                    {p.label}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
          <TouchableOpacity
            onPress={() => setShareVisible(true)}
            style={[styles.shareBtn, { backgroundColor: c.accentSoft, borderColor: c.glassLine }]}
          >
            <SvgIcon name="share-card" size={16} color={c.accent} />
            <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
              分享海报
            </Text>
          </TouchableOpacity>
        </View>

        {/* 年度听歌报告沉浸入口卡片（支持切换年份） */}
        <View style={styles.annualCard}>
          <Svg width="100%" height="100%" viewBox="0 0 360 122" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id="archiveAnnualGrad" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor="#6E44FF" />
                <Stop offset="0.54" stopColor="#C845B5" />
                <Stop offset="1" stopColor="#FA8C43" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="360" height="122" rx="20" fill="url(#archiveAnnualGrad)" />
            <Circle cx="322" cy="18" r="52" fill="#FFFFFF" opacity="0.14" />
            <Circle cx="36" cy="112" r="42" fill="#FDE68A" opacity="0.16" />
          </Svg>
          <View style={styles.annualTopRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text size={10} color="rgba(255,255,255,0.9)" style={{ fontWeight: '800', letterSpacing: 1 }}>
                ✦ {annualYear} ANNUAL MUSIC REPORT
              </Text>
              <Text size={18} color="#FFFFFF" style={{ fontWeight: '900', marginTop: 3 }}>
                {annualYear} 年度听歌报告已生成
              </Text>
              <Text size={11} color="rgba(255,255,255,0.88)" style={{ marginTop: 2 }}>
                12 页动态画卷 · 四季手账 · 音乐人格卡
              </Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`开启 ${annualYear} 年度听歌报告`}
              activeOpacity={0.86}
              onPress={() => setAnnualVisible(true)}
              style={styles.annualOpenBtn}
            >
              <Text size={12} color="#6D28D9" style={{ fontWeight: '800' }}>
                开启报告
              </Text>
              <Icon name="chevron-right" rawSize={13} color="#6D28D9" />
            </TouchableOpacity>
          </View>
          {availableYears.length > 0 ? (
            <View style={styles.yearChipRow}>
              {availableYears.map((yr) => {
                const active = yr === annualYear
                return (
                  <TouchableOpacity
                    key={yr}
                    activeOpacity={0.8}
                    onPress={() => setAnnualYear(yr)}
                    style={[
                      styles.yearChip,
                      active && styles.yearChipActive,
                    ]}
                  >
                    <Text size={11} color={active ? '#6D28D9' : '#FFFFFF'} style={{ fontWeight: '700' }}>
                      {yr} 年
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          ) : null}
        </View>

        {/* 核心指标 Hero 卡片 */}
        <View style={[styles.heroCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          <View style={styles.heroHead}>
            <Text size={12} color={c.muted}>
              {summary.periodLabel} · {summary.dateRangeLabel}
            </Text>
            <TouchableOpacity onPress={() => setNavActiveId('nav_play_history')}>
              <Text size={12} color={c.accent} style={{ fontWeight: '600' }}>
                按日明细 ›
              </Text>
            </TouchableOpacity>
          </View>
          <View style={styles.heroNumRow}>
            <Text size={38} color={c.text} style={styles.heroNum}>
              {summary.hoursText}
            </Text>
            <Text size={14} color={c.muted} style={{ marginBottom: 6 }}>
              小时（{summary.minutesText} 分钟）
            </Text>
          </View>
          <View style={styles.metricGrid}>
            {[
              { label: '活跃天数', value: `${summary.activeDays} / ${summary.totalDays}` },
              { label: '最长连续', value: `${summary.longestStreak} 天` },
              { label: '收听曲目', value: `${summary.uniqueTracks} 首` },
              { label: '涉及歌手', value: `${summary.uniqueArtists} 位` },
            ].map((m) => (
              <View key={m.label} style={[styles.metricBox, { backgroundColor: c.card }]}>
                <Text size={15} color={c.text} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
                  {m.value}
                </Text>
                <Text size={11} color={c.muted} style={{ marginTop: 2 }}>
                  {m.label}
                </Text>
              </View>
            ))}
          </View>
          {summary.busiestDay ? (
            <Text size={11} color={c.muted} style={{ marginTop: 8 }}>
              最沉浸的一天：{summary.busiestDay.date}（{formatDurationBrief(summary.busiestDay.seconds)}）
            </Text>
          ) : null}
        </View>

        {/* 趋势柱状图 */}
        <View style={[styles.card, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          <Text size={14} color={c.text} style={{ fontWeight: '700', marginBottom: 10 }}>
            收听时长趋势
          </Text>
          <View style={styles.chartWrap}>
            <Svg width="100%" height={138} viewBox="0 0 320 138">
              {summary.series.map((pt, idx) => {
                const count = Math.max(1, summary.series.length)
                const slot = 320 / count
                const barW = Math.max(4, Math.min(22, slot * 0.6))
                const h = pt.seconds > 0 ? Math.max(6, Math.round((pt.seconds / maxSeconds) * 96)) : 3
                const x = idx * slot + (slot - barW) / 2
                const y = 108 - h
                return (
                  <Rect
                    key={pt.key}
                    x={x}
                    y={y}
                    width={barW}
                    height={h}
                    rx={Math.min(5, barW / 2)}
                    fill={pt.seconds > 0 ? c.accent : c.line}
                    fillOpacity={pt.seconds > 0 ? 0.9 : 0.7}
                  />
                )
              })}
              {summary.series.map((pt, idx) => {
                if (!pt.label) return null
                const count = Math.max(1, summary.series.length)
                const slot = 320 / count
                const cx = idx * slot + slot / 2
                return (
                  <SvgText
                    key={`${pt.key}_lbl`}
                    x={cx}
                    y={128}
                    fontSize="10"
                    fill={c.muted}
                    textAnchor="middle"
                  >
                    {pt.label}
                  </SvgText>
                )
              })}
            </Svg>
          </View>
        </View>

        {/* 最常听单曲 */}
        <View style={[styles.card, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          <Text size={14} color={c.text} style={{ fontWeight: '700', marginBottom: 10 }}>
            最常循环单曲 Top {Math.min(10, summary.topTracks.length || 10)}
          </Text>
          {summary.topTracks.length ? (
            summary.topTracks.map((track, idx) => {
              const pct = Math.max(8, Math.round((track.seconds / Math.max(1, summary.topTracks[0].seconds)) * 100))
              return (
                <TouchableOpacity
                  key={track.id}
                  onPress={() => jumpSearch(`${track.name} ${track.singer}`)}
                  style={[styles.rankRow, { borderTopColor: idx === 0 ? 'transparent' : c.line }]}
                >
                  <View style={[styles.rankNum, { backgroundColor: idx < 3 ? c.accentSoft : c.card }]}>
                    <Text size={11} color={idx < 3 ? c.accent : c.muted} style={{ fontWeight: '700' }}>
                      {idx + 1}
                    </Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.rankTitleRow}>
                      <Text size={13} color={c.text} numberOfLines={1} style={{ flex: 1, fontWeight: '600' }}>
                        {track.name}
                      </Text>
                      <Text size={11} color={c.muted} style={{ fontVariant: ['tabular-nums'] }}>
                        {formatDurationBrief(track.seconds)}
                      </Text>
                    </View>
                    <Text size={11} color={c.muted} numberOfLines={1} style={{ marginTop: 2 }}>
                      {track.singer}
                    </Text>
                    <View style={[styles.barTrack, { backgroundColor: c.card }]}>
                      <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: c.accent }]} />
                    </View>
                  </View>
                </TouchableOpacity>
              )
            })
          ) : (
            <View style={styles.emptyTip}>
              <Text size={13} color={c.muted}>
                该周期内还没有收听记录，播放歌曲后会自动统计
              </Text>
            </View>
          )}
        </View>

        {/* 最常听歌手 */}
        <View style={[styles.card, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          <Text size={14} color={c.text} style={{ fontWeight: '700', marginBottom: 10 }}>
            常听歌手画像
          </Text>
          {summary.topArtists.length ? (
            <View style={styles.artistChips}>
              {summary.topArtists.map((artist, idx) => (
                <TouchableOpacity
                  key={artist.name}
                  onPress={() => jumpSearch(artist.name)}
                  style={[styles.artistPill, { backgroundColor: c.card, borderColor: c.line }]}
                >
                  <Text size={12} color={idx < 3 ? c.accent : c.text} style={{ fontWeight: '700' }}>
                    {artist.name}
                  </Text>
                  <Text size={10} color={c.muted}>
                    {formatDurationBrief(artist.seconds)} · {artist.trackCount} 首
                  </Text>
                  <Icon name="chevron-right" size={12} color={c.muted} />
                </TouchableOpacity>
              ))}
            </View>
          ) : (
            <Text size={12} color={c.muted}>
              听歌积累后将自动展示你的核心歌手分布
            </Text>
          )}
        </View>
      </ScrollView>

      <ShareCardModal visible={shareVisible} summary={summary} onClose={() => setShareVisible(false)} />
      <AnnualReportModal
        visible={annualVisible}
        initialYear={annualYear}
        onClose={() => setAnnualVisible(false)}
      />
    </View>
  )
})

const styles = StyleSheet.create({
  page: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 44,
    gap: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  annualCard: {
    borderRadius: 20,
    overflow: 'hidden',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
  },
  annualTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  annualOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 13,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
  },
  yearChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  yearChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  yearChipActive: {
    backgroundColor: '#FFFFFF',
  },
  heroCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  heroHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroNumRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    marginTop: 8,
    marginBottom: 14,
  },
  heroNum: {
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    lineHeight: 44,
  },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricBox: {
    width: '48%',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  chartWrap: {
    width: '100%',
    alignItems: 'center',
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rankNum: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    marginTop: 6,
    overflow: 'hidden',
  },
  barFill: {
    height: 4,
    borderRadius: 2,
  },
  emptyTip: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  artistChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  artistPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
