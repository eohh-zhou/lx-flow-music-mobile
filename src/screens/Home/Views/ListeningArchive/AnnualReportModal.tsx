import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Animated,
  Dimensions,
  Easing,
  FlatList,
  Modal as RNModal,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { useStatusbarHeight } from '@/store/common/hook'
import { useIsPlay } from '@/store/player/hook'
import listState from '@/store/list/state'
import { getListMusics, playOnlineList } from '@/core/list'
import { pause, play } from '@/core/player/player'
import { getPlayHistory } from '@/utils/data'
import { toast } from '@/utils/tools'
import { getListeningStats, onListeningStats } from '@/core/player/listeningStats'
import {
  buildMobileAnnualReport,
  getAvailableAnnualYears,
  type AnnualReportData,
  type AnnualTrackItem,
  type SeasonKey,
} from '@/core/player/annualReport'
import AnnualPosterModal from './AnnualPosterModal'

type SlideId =
  | 'cover'
  | 'time'
  | 'calendar'
  | 'seasons'
  | 'rhythm'
  | 'artist_hero'
  | 'artists_top'
  | 'song_hero'
  | 'top_tracks'
  | 'journey'
  | 'achievements'
  | 'finale'

interface SlideSpec {
  id: SlideId
  label: string
  grad: [string, string, string]
  dark: boolean
}

const SLIDES: SlideSpec[] = [
  { id: 'cover', label: '封面', grad: ['#ECE4FF', '#FAF2FB', '#F9E7F4'], dark: false },
  { id: 'time', label: '时光', grad: ['#E4D9FF', '#F5EEFF', '#FFEDF6'], dark: false },
  { id: 'calendar', label: '年历', grad: ['#FFE7F0', '#F5EBFF', '#E8EEFF'], dark: false },
  { id: 'seasons', label: '四季', grad: ['#FFF0CB', '#FFE1C3', '#F9E4F1'], dark: false },
  { id: 'rhythm', label: '节律', grad: ['#0C1433', '#152559', '#1D1844'], dark: true },
  { id: 'artist_hero', label: '年度歌手', grad: ['#FFE7F0', '#F2E7FF', '#E9F0FF'], dark: false },
  { id: 'artists_top', label: '歌手榜', grad: ['#F2EAFF', '#FBF1FA', '#FFEFE7'], dark: false },
  { id: 'song_hero', label: '年度歌曲', grad: ['#E6DCFF', '#F6EEFF', '#FFEBF4'], dark: false },
  { id: 'top_tracks', label: '年度歌单', grad: ['#EFE7FF', '#FBF2FA', '#F7ECFF'], dark: false },
  { id: 'journey', label: '词典漫游', grad: ['#0B1330', '#142352', '#19143C'], dark: true },
  { id: 'achievements', label: '年度成就', grad: ['#E9E0FF', '#F6F0FF', '#FFF0EA'], dark: false },
  { id: 'finale', label: '音乐人格', grad: ['#F4EBFF', '#FFEDE4', '#FFDFC9'], dark: false },
]

const TILE_COLORS = ['#A78BFA', '#F472B6', '#60A5FA', '#FB923C', '#34D399', '#818CF8', '#F59E0B', '#EC4899']
const HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 }

const GradientCanvas = memo(
  ({ id, grad, width, height }: { id: string; grad: [string, string, string]; width: number; height: number }) => (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id={`slideBg_${id}`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={grad[0]} />
          <Stop offset="0.52" stopColor={grad[1]} />
          <Stop offset="1" stopColor={grad[2]} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width={width} height={height} fill={`url(#slideBg_${id})`} />
      <Circle cx={width * 0.88} cy={height * 0.14} r={width * 0.42} fill="#C4B5FD" opacity="0.22" />
      <Circle cx={width * 0.14} cy={height * 0.86} r={width * 0.46} fill="#FDBA74" opacity="0.18" />
    </Svg>
  )
)

export default memo(
  ({
    visible,
    initialYear,
    onClose,
  }: {
    visible: boolean
    initialYear?: string
    onClose: () => void
  }) => {
    const statusbarHeight = useStatusbarHeight()
    const isPlay = useIsPlay()
    const [viewport, setViewport] = useState(() => {
      const win = Dimensions.get('window')
      return { width: win.width, height: win.height }
    })
    const screenW = viewport.width
    const screenH = viewport.height
    const flatListRef = useRef<FlatList<SlideSpec>>(null)

    const [statsTick, setStatsTick] = useState(0)
    const [selectedYear, setSelectedYear] = useState(initialYear || String(new Date().getFullYear()))
    const [pageIndex, setPageIndex] = useState(0)
    const [animatedMinutes, setAnimatedMinutes] = useState(0)
    const [activeSeasonKey, setActiveSeasonKey] = useState<SeasonKey>('autumn')
    const [activeSource, setActiveSource] = useState('all')
    const [posterVisible, setPosterVisible] = useState(false)
    const [bgmName, setBgmName] = useState('')
    const bgmStartedRef = useRef(false)

    const [coverByTrackId, setCoverByTrackId] = useState<Map<string, string>>(() => new Map())
    const [coverByArtist, setCoverByArtist] = useState<Map<string, string>>(() => new Map())
    const musicLookupRef = useRef<Map<string, LX.Music.MusicInfoOnline>>(new Map())

    // Continuous animations (60fps native driver)
    const spinVal = useRef(new Animated.Value(0)).current
    const pulseVal = useRef(new Animated.Value(0)).current
    const marqueeVal = useRef(new Animated.Value(0)).current
    const swayVal = useRef(new Animated.Value(0)).current
    const enterVal = useRef(new Animated.Value(0)).current

    useEffect(() => onListeningStats(() => setStatsTick((t) => t + 1)), [])

    useEffect(() => {
      if (visible) {
        if (initialYear) setSelectedYear(initialYear)
      } else {
        bgmStartedRef.current = false
        setBgmName('')
      }
    }, [visible, initialYear])

    // Start ambient continuous loops when visible
    useEffect(() => {
      if (!visible) return
      spinVal.setValue(0)
      pulseVal.setValue(0)
      marqueeVal.setValue(0)
      swayVal.setValue(0)

      const spinLoop = Animated.loop(
        Animated.timing(spinVal, {
          toValue: 1,
          duration: 14000,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      )
      const pulseLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseVal, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(pulseVal, { toValue: 0, duration: 1300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      )
      const marqueeLoop = Animated.loop(
        Animated.timing(marqueeVal, {
          toValue: 1,
          duration: 16000,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      )
      const swayLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(swayVal, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
          Animated.timing(swayVal, { toValue: -1, duration: 1800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        ])
      )
      spinLoop.start()
      pulseLoop.start()
      marqueeLoop.start()
      swayLoop.start()
      return () => {
        spinLoop.stop()
        pulseLoop.stop()
        marqueeLoop.stop()
        swayLoop.stop()
      }
    }, [visible, spinVal, pulseVal, marqueeVal, swayVal])

    // Hydrate real album covers and playable tracks from playlists + play history
    useEffect(() => {
      if (!visible) return
      let alive = true
      void (async () => {
        const nextCoverById = new Map<string, string>()
        const nextCoverByArtist = new Map<string, string>()
        const nextMusicMap = new Map<string, LX.Music.MusicInfoOnline>()

        const indexTrack = (item: any) => {
          if (!item?.id) return
          const id = String(item.id)
          const key = `${item.source || 'local'}:${id}`
          if (item.source && item.source !== 'local') {
            if (!nextMusicMap.has(id)) nextMusicMap.set(id, item)
            if (!nextMusicMap.has(key)) nextMusicMap.set(key, item)
          }
          const pic = item.meta?.picUrl || ''
          if (pic) {
            if (!nextCoverById.has(id)) nextCoverById.set(id, pic)
            if (!nextCoverById.has(key)) nextCoverById.set(key, pic)
            const firstArtist = String(item.singer || '').split(/[、,，/&]+/)[0]?.trim().toLowerCase()
            if (firstArtist && !nextCoverByArtist.has(firstArtist)) nextCoverByArtist.set(firstArtist, pic)
          }
        }

        const listIds = ['default', 'love', ...listState.userList.map((u) => u.id)]
        const [allLists, history] = await Promise.all([
          Promise.all(listIds.map((id) => getListMusics(id).catch(() => []))),
          getPlayHistory().catch(() => []),
        ])
        for (const list of allLists) {
          for (const m of list) indexTrack(m)
        }
        for (const h of history) indexTrack(h?.musicInfo)

        if (!alive) return
        musicLookupRef.current = nextMusicMap
        setCoverByTrackId(nextCoverById)
        setCoverByArtist(nextCoverByArtist)
      })()
      return () => {
        alive = false
      }
    }, [visible])

    const ledger = useMemo(() => getListeningStats(), [statsTick, visible])
    const availableYears = useMemo(() => getAvailableAnnualYears(ledger), [ledger])
    const data: AnnualReportData = useMemo(
      () => buildMobileAnnualReport(ledger, selectedYear, { coverByTrackId, coverByArtist }),
      [ledger, selectedYear, coverByTrackId, coverByArtist]
    )

    useEffect(() => {
      if (!visible) return
      setActiveSeasonKey(data.dominantSeason.key)
      setActiveSource('all')
      setPageIndex(0)
      flatListRef.current?.scrollToOffset({ offset: 0, animated: false })
    }, [visible, selectedYear])

    // Auto-start annual song BGM when report opens & has playable match
    useEffect(() => {
      if (!visible || !data.hasData || bgmStartedRef.current) return
      const playable: LX.Music.MusicInfoOnline[] = []
      for (const t of data.topTracks) {
        const hit = musicLookupRef.current.get(t.id) || musicLookupRef.current.get(t.key)
        if (hit) playable.push(hit)
      }
      if (!playable.length) return
      bgmStartedRef.current = true
      setBgmName(playable[0].name)
      void playOnlineList(`annual_report_${data.year}`, playable, 0).catch(() => {})
    }, [visible, data])

    // Page-enter fade+slide & minute rolling counter
    useEffect(() => {
      if (!visible) return
      enterVal.setValue(0)
      Animated.timing(enterVal, {
        toValue: 1,
        duration: 460,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start()

      if (SLIDES[pageIndex]?.id === 'time') {
        const target = data.totalMinutes
        const start = Date.now()
        const dur = 850
        let raf = 0
        const step = () => {
          const p = Math.min(1, (Date.now() - start) / dur)
          const eased = 1 - Math.pow(1 - p, 3)
          setAnimatedMinutes(Math.round(target * eased))
          if (p < 1) raf = requestAnimationFrame(step)
        }
        raf = requestAnimationFrame(step)
        return () => cancelAnimationFrame(raf)
      }
    }, [visible, pageIndex, data.totalMinutes, enterVal])

    const handleClose = useCallback(() => {
      if (bgmStartedRef.current) {
        void pause().catch(() => {})
        bgmStartedRef.current = false
      }
      setPosterVisible(false)
      onClose()
    }, [onClose])

    const handleToggleBgm = useCallback(() => {
      if (isPlay) {
        void pause()
      } else {
        play()
      }
    }, [isPlay])

    const handlePlayTrack = useCallback((track: AnnualTrackItem) => {
      const hit = musicLookupRef.current.get(track.id) || musicLookupRef.current.get(track.key)
      if (!hit) {
        toast(`《${track.name}》暂未在本地缓存曲库中，可前往搜索试听`)
        return
      }
      setBgmName(hit.name)
      bgmStartedRef.current = true
      void playOnlineList(`annual_report_${selectedYear}`, [hit], 0).catch(() => {})
    }, [selectedYear])

    const goToPage = useCallback(
      (idx: number) => {
        const safe = Math.max(0, Math.min(SLIDES.length - 1, idx))
        setPageIndex(safe)
        flatListRef.current?.scrollToOffset({ offset: safe * screenH, animated: true })
      },
      [screenH]
    )

    const handleMomentumEnd = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const idx = Math.round(e.nativeEvent.contentOffset.y / Math.max(1, screenH))
        setPageIndex(Math.max(0, Math.min(SLIDES.length - 1, idx)))
      },
      [screenH]
    )

    const cycleYear = useCallback(() => {
      if (availableYears.length <= 1) return
      const curIdx = availableYears.indexOf(selectedYear)
      const next = availableYears[(curIdx + 1) % availableYears.length]
      bgmStartedRef.current = false
      setSelectedYear(next)
    }, [availableYears, selectedYear])

    const spinDeg = spinVal.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
    const pulseScale = pulseVal.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] })
    const swayDeg = swayVal.interpolate({ inputRange: [-1, 1], outputRange: ['-4deg', '4deg'] })
    const marqueeX = marqueeVal.interpolate({ inputRange: [0, 1], outputRange: [0, -screenW * 0.85] })
    const marqueeXRev = marqueeVal.interpolate({ inputRange: [0, 1], outputRange: [-screenW * 0.85, 0] })
    const enterTranslate = enterVal.interpolate({ inputRange: [0, 1], outputRange: [22, 0] })

    const currentSlide = SLIDES[pageIndex] ?? SLIDES[0]
    const topBarInk = currentSlide.dark ? '#F4F7FF' : '#241D34'
    const topArtist = data.topArtists[0] ?? null
    const topTrack = data.topTracks[0] ?? null
    const selectedSeason =
      data.seasons.find((s) => s.key === activeSeasonKey) ?? data.dominantSeason
    const activeMonths = useMemo(() => data.months.filter((m) => m.seconds > 0).slice(0, 6), [data.months])
    const maxHourSec = useMemo(() => Math.max(1, ...data.hours), [data.hours])

    const renderCoverTile = (cover: string | undefined, label: string, idx: number, style: any) => (
      <View style={[style, !cover && { backgroundColor: TILE_COLORS[idx % TILE_COLORS.length], alignItems: 'center', justifyContent: 'center' }]}>
        {cover ? (
          <Image url={cover} style={{ width: '100%', height: '100%' }} />
        ) : (
          <Text size={22} color="#FFFFFF" style={{ fontWeight: '800' }}>
            {(label || '♫').slice(0, 1)}
          </Text>
        )}
      </View>
    )

    const renderSlide = ({ item, index }: { item: SlideSpec; index: number }) => {
      const topPad = statusbarHeight + 58
      const isCurrent = index === pageIndex
      const contentAnimStyle = isCurrent
        ? { opacity: enterVal, transform: [{ translateY: enterTranslate }] }
        : { opacity: 1 }

      return (
        <View style={{ width: screenW, height: screenH, overflow: 'hidden' }}>
          <GradientCanvas id={item.id} grad={item.grad} width={screenW} height={screenH} />

          <Animated.View style={[styles.slideInner, { paddingTop: topPad }, contentAnimStyle]}>
            {/* P1: COVER */}
            {item.id === 'cover' ? (
              <View style={styles.centerFlex}>
                <View style={styles.collageStrip}>
                  <Animated.View style={[styles.collageRow, { transform: [{ translateX: marqueeX }] }]}>
                    {[...Array(10)].map((_, i) => {
                      const t = data.topTracks[i % Math.max(1, data.topTracks.length)]
                      return (
                        <View key={i} style={styles.collageCardWrap}>
                          {renderCoverTile(t?.cover, t?.name || '♫', i, styles.collageTile)}
                        </View>
                      )
                    })}
                  </Animated.View>
                </View>

                <View style={styles.yearBadgePill}>
                  <Text size={11} color="#7C3AED" style={{ fontWeight: '800', letterSpacing: 1.6 }}>
                    {data.year} ANNUAL MUSIC REPORT
                  </Text>
                </View>
                <Text size={34} color="#241D34" style={styles.coverTitle}>
                  将一年的声音{'\n'}装订成册
                </Text>
                <Text size={13} color="#5F5378" style={{ textAlign: 'center', marginTop: 8 }}>
                  音乐陪你走过 {data.companionDays} 天（始于 {data.firstDate.replace(/-/g, '.')}）
                </Text>

                <View style={styles.chapterBox}>
                  {[
                    ['[01]', 'TIME', '时光'],
                    ['[02]', 'LOVE', '热爱'],
                    ['[03]', 'JOURNEY', '漫游'],
                    ['[04]', 'DISCOVERY', '奇遇'],
                  ].map(([no, en, zh]) => (
                    <View key={no} style={styles.chapterRow}>
                      <Text size={11} color="#7C3AED" style={{ fontWeight: '800', width: 32 }}>
                        {no}
                      </Text>
                      <Text size={13} color="#241D34" style={{ fontWeight: '800', letterSpacing: 1 }}>
                        {en}
                      </Text>
                      <Text size={12} color="#6D6185">
                        · {zh}
                      </Text>
                    </View>
                  ))}
                </View>

                <Animated.View style={{ transform: [{ scale: pulseScale }], marginTop: 22 }}>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => goToPage(1)}
                    style={styles.ctaPrimary}
                  >
                    <Text size={15} color="#FFFFFF" style={{ fontWeight: '800' }}>
                      翻开我的 {data.year} 年 →
                    </Text>
                  </TouchableOpacity>
                </Animated.View>
              </View>
            ) : null}

            {/* P2: TIME & ROLLING MINUTES */}
            {item.id === 'time' ? (
              <View style={styles.centerFlex}>
                <View style={styles.vinylArcRow}>
                  {[0, 1, 2, 3, 4].map((i) => {
                    const t = data.topTracks[i]
                    const sz = i === 2 ? 104 : i === 1 || i === 3 ? 82 : 62
                    const mt = i === 2 ? 0 : i === 1 || i === 3 ? 22 : 44
                    return (
                      <Animated.View
                        key={i}
                        style={[
                          styles.arcDiscWrap,
                          { width: sz, height: sz, borderRadius: sz / 2, marginTop: mt, marginHorizontal: -6, transform: [{ rotate: spinDeg }] },
                        ]}
                      >
                        {renderCoverTile(t?.cover, t?.name || '♫', i + 2, { width: sz, height: sz, borderRadius: sz / 2, overflow: 'hidden' })}
                        <View style={styles.arcHole} />
                      </Animated.View>
                    )
                  })}
                </View>

                <Text size={11} color="#7C3AED" style={styles.eyebrow}>
                  CHAPTER [01] · TIME
                </Text>
                <Text size={14} color="#5D5174" style={{ marginTop: 4 }}>
                  今年你的听歌分钟数
                </Text>
                <Text size={76} color="#6D43E8" style={styles.bigCount}>
                  {animatedMinutes}
                </Text>
                <View style={styles.softPill}>
                  <Text size={12} color="#6D43E8" style={{ fontWeight: '700' }}>
                    约 {data.totalHoursText} 小时
                  </Text>
                </View>
                <View style={styles.factsBox}>
                  <Text size={14} color="#2C233F" style={{ textAlign: 'center', lineHeight: 24 }}>
                    全年听歌 <Text size={17} color="#E11D48" style={{ fontWeight: '800' }}>{data.activeDays}</Text> 天 · 最长连续 <Text size={17} color="#E11D48" style={{ fontWeight: '800' }}>{data.longestStreak}</Text> 天{'\n'}
                    共听过 <Text size={17} color="#7C3AED" style={{ fontWeight: '800' }}>{data.uniqueTracks}</Text> 首歌 · 遇见 <Text size={17} color="#7C3AED" style={{ fontWeight: '800' }}>{data.uniqueArtists}</Text> 位歌手
                  </Text>
                  <Text size={13} color="#6B5F82" style={{ marginTop: 10, textAlign: 'center' }}>
                    {data.summaryComment}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* P3: CALENDAR HEATMAP & JOURNAL */}
            {item.id === 'calendar' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#7C3AED" style={styles.eyebrow}>
                  {data.year} 听歌年历 & 月度手账
                </Text>
                <Text size={22} color="#241D34" style={{ fontWeight: '800', marginBottom: 12 }}>
                  每一格微光，都是听歌的日子
                </Text>

                <View style={styles.heatGrid}>
                  {data.heatmapByMonth.map((days, mIdx) => (
                    <View key={mIdx} style={styles.heatMonthCell}>
                      <Text size={9} color="#6E6285" style={{ fontWeight: '700', marginBottom: 3 }}>
                        {mIdx + 1}月
                      </Text>
                      <View style={styles.heatDotsWrap}>
                        {days.map((d) => (
                          <View
                            key={d.date}
                            style={[
                              styles.heatDot,
                              {
                                backgroundColor:
                                  d.level === 0
                                    ? 'rgba(130,115,170,0.14)'
                                    : d.level === 1
                                      ? 'rgba(244,114,182,0.42)'
                                      : d.level === 2
                                        ? 'rgba(236,72,153,0.65)'
                                        : d.level === 3
                                          ? 'rgba(168,85,247,0.82)'
                                          : '#7C3AED',
                              },
                            ]}
                          />
                        ))}
                      </View>
                    </View>
                  ))}
                </View>

                <View style={styles.journalWrap}>
                  {activeMonths.map((m) => (
                    <View key={m.month} style={styles.journalLine}>
                      <View style={styles.monthTag}>
                        <Text size={10} color="#241D34" style={{ fontWeight: '800' }}>
                          {m.month}月
                        </Text>
                      </View>
                      <View style={styles.tapePill}>
                        {m.cover ? <Image url={m.cover} style={styles.tapeCover} /> : null}
                        <Text size={12} color="#241D34" style={{ fontWeight: '700' }} numberOfLines={1}>
                          {m.topArtist || '静享旋律'}
                        </Text>
                        <Text size={11} color="#6D6185" numberOfLines={1} style={{ flex: 1 }}>
                          {m.topTrackName ? `《${m.topTrackName}》` : `${Math.max(1, Math.round(m.seconds / 60))} 分钟`}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>

                <Text size={12} color="#5D5174" style={{ textAlign: 'center', marginTop: 'auto', marginBottom: 24 }}>
                  <Text size={13} color="#7C3AED" style={{ fontWeight: '800' }}>{data.peakMonth} 月</Text> 是你听歌最沉浸的月份
                  {data.emptyMonths > 0 ? ` · 另有 ${data.emptyMonths} 个月在认真听世界` : ''}
                </Text>
              </View>
            ) : null}

            {/* P4: FOUR SEASONS & POSTAGE STAMP */}
            {item.id === 'seasons' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#C26D1F" style={styles.eyebrow}>
                  四季听歌占比 & 声音邮票
                </Text>
                <Text size={22} color="#2A1E18" style={{ fontWeight: '800' }}>
                  {selectedSeason.label}日关键词：{selectedSeason.keyword}
                </Text>

                <View style={styles.stampStage}>
                  <View style={styles.postageStamp}>
                    {renderCoverTile(selectedSeason.cover, selectedSeason.label, 3, styles.stampImg)}
                    <Text size={10} color="#D97706" style={{ fontWeight: '800', marginTop: 10 }}>
                      #{selectedSeason.label}日代表曲
                    </Text>
                    <Text size={16} color="#241D34" style={{ fontWeight: '800', marginTop: 2 }} numberOfLines={1}>
                      {selectedSeason.topTrackName ? `《${selectedSeason.topTrackName}》` : '四季留声'}
                    </Text>
                    <Text size={11} color="#736688" numberOfLines={1}>
                      {selectedSeason.topArtist || '点下方四季卡片切换'}
                    </Text>
                  </View>
                  <Text size={13} color="#664F40" style={{ textAlign: 'center', marginTop: 14, paddingHorizontal: 12 }}>
                    {selectedSeason.quote}
                  </Text>
                </View>

                <View style={styles.seasonRow}>
                  {data.seasons.map((s) => {
                    const bg =
                      s.key === 'spring'
                        ? '#D1FAE5'
                        : s.key === 'summer'
                          ? '#FCE7F3'
                          : s.key === 'autumn'
                            ? '#FFEDD5'
                            : '#DBEAFE'
                    const active = activeSeasonKey === s.key
                    return (
                      <TouchableOpacity
                        key={s.key}
                        activeOpacity={0.82}
                        onPress={() => setActiveSeasonKey(s.key)}
                        style={[
                          styles.seasonCard,
                          { backgroundColor: bg, borderColor: active ? '#7C3AED' : 'transparent' },
                        ]}
                      >
                        <Text size={11} color="#241D34" style={{ fontWeight: '700' }}>
                          {s.label}季
                        </Text>
                        <Text size={18} color="#241D34" style={{ fontWeight: '800', marginVertical: 2 }}>
                          {s.percent}%
                        </Text>
                        <Text size={9} color="#5D5174" numberOfLines={1}>
                          {s.seconds > 0 ? `${Math.max(1, Math.round(s.seconds / 60))}m` : '生活ING'}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>
            ) : null}

            {/* P5: 24H RHYTHM & LATE NIGHT */}
            {item.id === 'rhythm' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#9EC5FF" style={styles.eyebrow}>
                  24H 听歌节律 · 昼夜星轨
                </Text>
                <Text size={24} color="#FFFFFF" style={{ fontWeight: '800' }}>
                  你最爱在 <Text size={24} color="#FFD479" style={{ fontWeight: '800' }}>{data.peakPeriodName}</Text> 听歌
                </Text>
                <Text size={12} color="rgba(220,232,255,0.78)" style={{ marginTop: 4, marginBottom: 16 }}>
                  {data.peakHourRange} 是你全年最活跃的黄金时段
                </Text>

                <View style={styles.rhythmCard}>
                  <View style={styles.rhythmBars}>
                    {data.hours.map((sec, h) => {
                      const pct = sec > 0 ? Math.max(12, Math.round((sec / maxHourSec) * 100)) : 5
                      const isPeak = h === data.peakHour
                      return (
                        <View key={h} style={styles.hourBarCol}>
                          <View style={styles.hourTrack}>
                            <View
                              style={[
                                styles.hourStem,
                                {
                                  height: `${pct}%`,
                                  backgroundColor: isPeak ? '#FFD479' : 'rgba(158,197,255,0.72)',
                                },
                              ]}
                            >
                              <View style={[styles.hourDot, isPeak && { backgroundColor: '#FFD479', width: 8, height: 8 }]} />
                            </View>
                          </View>
                          <Text size={9} color="rgba(205,220,255,0.68)">
                            {h % 6 === 0 ? `${String(h).padStart(2, '0')}` : ''}
                          </Text>
                        </View>
                      )
                    })}
                  </View>
                </View>

                {data.lateNightHighlight ? (
                  <View style={styles.nightHighlight}>
                    {renderCoverTile(data.lateNightHighlight.cover, '☾', 5, styles.nightThumb)}
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                      <Text size={10} color="#9EC5FF" style={{ fontWeight: '700' }}>
                        {data.lateNightHighlight.hasLateNight ? '深夜陪伴时刻' : '最沉浸的一天'}
                      </Text>
                      <Text size={15} color="#FFD479" style={{ fontWeight: '800' }}>
                        {data.lateNightHighlight.dateLabel} · {data.lateNightHighlight.hourLabel}
                      </Text>
                      <Text size={12} color="rgba(235,242,255,0.88)" numberOfLines={1}>
                        还在听《{data.lateNightHighlight.trackName || '心头好歌'}》
                      </Text>
                    </View>
                  </View>
                ) : null}

                <Text size={12} color="rgba(220,232,255,0.76)" style={{ textAlign: 'center', marginTop: 'auto', marginBottom: 24 }}>
                  {data.peakPeriodQuote}
                </Text>
              </View>
            ) : null}

            {/* P6: CHAPTER 02 LOVE - ANNUAL ARTIST HERO */}
            {item.id === 'artist_hero' ? (
              <View style={styles.centerFlex}>
                <Animated.View style={{ transform: [{ scale: pulseScale }], alignItems: 'center' }}>
                  <Svg width={56} height={56} viewBox="0 0 80 80">
                    <Defs>
                      <LinearGradient id="heartGold" x1="0" y1="0" x2="1" y2="1">
                        <Stop offset="0" stopColor="#F9E2A8" />
                        <Stop offset="0.5" stopColor="#C89B54" />
                        <Stop offset="1" stopColor="#F4D798" />
                      </LinearGradient>
                    </Defs>
                    <Path
                      d="M40 68 C22 54 10 42 10 27 C10 17 18 10 27 10 C33 10 38 14 40 19 C42 14 47 10 53 10 C62 10 70 17 70 27 C70 42 58 54 40 68 Z"
                      fill="none"
                      stroke="url(#heartGold)"
                      strokeWidth="4.5"
                    />
                  </Svg>
                </Animated.View>
                <Text size={11} color="#B5843A" style={[styles.eyebrow, { marginTop: 4 }]}>
                  CHAPTER [02] · LOVE
                </Text>
                <Text size={13} color="#685C7E" style={{ marginTop: 4 }}>
                  {data.year} 年度歌手
                </Text>

                <View style={styles.artistHaloOuter}>
                  {renderCoverTile(topArtist?.cover, topArtist?.name || '乐', 1, styles.artistBigAvatar)}
                </View>

                <Text size={28} color="#241D34" style={{ fontWeight: '900', marginTop: 14, textAlign: 'center' }}>
                  ❦ {topArtist?.name || '暂无记录'} ❦
                </Text>
                <Text size={13} color="#6B5F82" style={{ marginTop: 6 }}>
                  你耳朵里的绝对主角，非 TA 莫属
                </Text>

                {topArtist ? (
                  <View style={styles.chipRow}>
                    <View style={styles.statChip}>
                      <Text size={12} color="#241D34">
                        陪伴 <Text size={13} color="#C026D3" style={{ fontWeight: '800' }}>{Math.max(1, Math.round(topArtist.seconds / 60))}</Text> 分钟
                      </Text>
                    </View>
                    <View style={styles.statChip}>
                      <Text size={12} color="#241D34">
                        播放 <Text size={13} color="#C026D3" style={{ fontWeight: '800' }}>{topArtist.plays}</Text> 次
                      </Text>
                    </View>
                    <View style={styles.statChip}>
                      <Text size={12} color="#241D34">
                        收听 <Text size={13} color="#C026D3" style={{ fontWeight: '800' }}>{topArtist.trackCount}</Text> 首
                      </Text>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* P7: TOP 5 ARTISTS NECKLACE */}
            {item.id === 'artists_top' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#7C3AED" style={styles.eyebrow}>
                  你的年度歌手榜
                </Text>
                <Text size={22} color="#241D34" style={{ fontWeight: '800', marginBottom: 8 }}>
                  声音挚友 TOP {Math.min(5, data.topArtists.length)}
                </Text>

                <View style={styles.pendantStage}>
                  <Svg width={screenW - 44} height={58} viewBox="0 0 320 58" style={{ position: 'absolute', top: 6 }}>
                    <Path d="M 8 4 Q 160 56 312 4" fill="none" stroke="#E09D8B" strokeWidth="2.4" strokeDasharray="5,3" />
                  </Svg>
                  <View style={styles.pendantRow}>
                    {[3, 1, 0, 2, 4]
                      .map((rankIdx) => ({ rankIdx, artist: data.topArtists[rankIdx] }))
                      .filter((entry): entry is { rankIdx: number; artist: NonNullable<typeof entry.artist> } => Boolean(entry.artist))
                      .map(({ rankIdx, artist }) => {
                        const isFirst = rankIdx === 0
                        const isSide = rankIdx === 1 || rankIdx === 2
                        const sz = isFirst ? 76 : isSide ? 56 : 46
                        const drop = isFirst ? 34 : isSide ? 22 : 10
                        return (
                          <Animated.View
                            key={artist.name}
                            style={[
                              styles.pendantCol,
                              { marginTop: drop, transform: [{ rotate: swayDeg }] },
                            ]}
                          >
                            <View style={styles.pendantBadge}>
                              <Text size={9} color="#FFFFFF" style={{ fontWeight: '800' }}>
                                TOP{rankIdx + 1}
                              </Text>
                            </View>
                            {renderCoverTile(artist.cover, artist.name, rankIdx, {
                              width: sz,
                              height: sz,
                              borderRadius: sz / 2,
                              overflow: 'hidden',
                              borderWidth: isFirst ? 3 : 2,
                              borderColor: '#F2B2A0',
                            })}
                          </Animated.View>
                        )
                      })}
                  </View>
                </View>

                <View style={styles.artistListBox}>
                  {data.topArtists.slice(0, 5).map((artist, idx) => (
                    <View key={artist.name} style={styles.artistListRow}>
                      <Text size={12} color="#7C3AED" style={{ fontWeight: '800', width: 28 }}>
                        {String(idx + 1).padStart(2, '0')}.
                      </Text>
                      <Text size={14} color="#241D34" style={{ fontWeight: '700', flex: 1 }} numberOfLines={1}>
                        {artist.name}
                      </Text>
                      <Text size={11} color="#6D6185">
                        {Math.max(1, Math.round(artist.seconds / 60))} 分钟 · {artist.trackCount} 首
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            {/* P8: ANNUAL SONG SPINNING VINYL */}
            {item.id === 'song_hero' ? (
              <View style={styles.centerFlex}>
                <Text size={11} color="#7C3AED" style={styles.eyebrow}>
                  {data.year} 年度歌曲
                </Text>
                <Text size={22} color="#241D34" style={{ fontWeight: '800', marginBottom: 20 }}>
                  单曲循环的心动频率
                </Text>

                <Animated.View style={[styles.bigVinylWrap, { transform: [{ rotate: spinDeg }] }]}>
                  {renderCoverTile(topTrack?.cover, topTrack?.name || '♫', 3, styles.bigVinylImg)}
                  <View style={styles.bigVinylCenter} />
                </Animated.View>

                {topTrack ? (
                  <View style={styles.songInfoWrap}>
                    <Text size={24} color="#241D34" style={{ fontWeight: '900', textAlign: 'center' }} numberOfLines={2}>
                      《{topTrack.name}》
                    </Text>
                    <Text size={14} color="#6B5F82" style={{ marginTop: 4 }}>
                      {topTrack.singer}
                    </Text>
                    <View style={styles.threeGrid}>
                      <View style={styles.threeBox}>
                        <Text size={10} color="#72658A">今年播放</Text>
                        <Text size={16} color="#6D43E8" style={{ fontWeight: '800', marginTop: 3 }}>
                          {topTrack.plays} 遍
                        </Text>
                      </View>
                      <View style={styles.threeBox}>
                        <Text size={10} color="#72658A">累计收听</Text>
                        <Text size={16} color="#6D43E8" style={{ fontWeight: '800', marginTop: 3 }}>
                          {Math.max(1, Math.round(topTrack.seconds / 60))} 分钟
                        </Text>
                      </View>
                      <View style={styles.threeBox}>
                        <Text size={10} color="#72658A">首次相遇</Text>
                        <Text size={14} color="#6D43E8" style={{ fontWeight: '800', marginTop: 4 }}>
                          {topTrack.firstDate.replace(/-/g, '.')}
                        </Text>
                      </View>
                    </View>
                    <TouchableOpacity
                      activeOpacity={0.85}
                      onPress={() => handlePlayTrack(topTrack)}
                      style={[styles.ctaPrimary, { marginTop: 14, paddingHorizontal: 22, height: 40 }]}
                    >
                      <Text size={13} color="#FFFFFF" style={{ fontWeight: '700' }}>
                        ▶ 播放这首年度单曲
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* P9: TOP 10 PLAYLIST */}
            {item.id === 'top_tracks' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#7C3AED" style={styles.eyebrow}>
                  {data.year} 年度歌单
                </Text>
                <Text size={22} color="#241D34" style={{ fontWeight: '800', marginBottom: 10 }}>
                  最常回放的 TOP {Math.min(10, data.topTracks.length)}
                </Text>

                <View style={styles.top10Container}>
                  <View style={styles.top10Col}>
                    {data.topTracks.slice(0, 10).map((track, idx) => (
                      <TouchableOpacity
                        key={track.key}
                        activeOpacity={0.75}
                        onPress={() => handlePlayTrack(track)}
                        style={styles.top10Item}
                      >
                        <Text size={11} color="#7C3AED" style={{ fontWeight: '800', width: 22 }}>
                          {String(idx + 1).padStart(2, '0')}.
                        </Text>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text size={12} color="#241D34" style={{ fontWeight: '700' }} numberOfLines={1}>
                            {track.name}
                          </Text>
                          <Text size={10} color="#6E6286" numberOfLines={1}>
                            {track.singer}
                          </Text>
                        </View>
                        <Text size={10} color="#7C3AED" style={{ fontWeight: '700' }}>
                          {track.plays}遍
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={styles.sideDiscCol} pointerEvents="none">
                    {data.topTracks.slice(0, 4).map((track, idx) => (
                      <Animated.View
                        key={track.key}
                        style={[styles.sideDiscWrap, { transform: [{ rotate: spinDeg }] }]}
                      >
                        {renderCoverTile(track.cover, track.name, idx + 1, styles.sideDiscImg)}
                      </Animated.View>
                    ))}
                  </View>
                </View>
              </View>
            ) : null}

            {/* P10: CHAPTER 03 JOURNEY - KEYWORDS & MARQUEE ROAM */}
            {item.id === 'journey' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#9EC5FF" style={styles.eyebrow}>
                  CHAPTER [03] · JOURNEY
                </Text>
                <Text size={22} color="#FFFFFF" style={{ fontWeight: '800', marginBottom: 12 }}>
                  年度词典 & 音乐漫游
                </Text>

                <View style={styles.kwWrap}>
                  {data.keywords.slice(0, 8).map((kw, idx) => (
                    <View
                      key={kw.word}
                      style={[styles.kwChip, idx === 0 && styles.kwChipMain]}
                    >
                      <Text size={idx === 0 ? 22 : 16} color="#FFE9AC" style={{ fontWeight: '800' }}>
                        {kw.word}
                      </Text>
                      <Text size={10} color="rgba(255,236,190,0.75)">
                        {kw.count}次
                      </Text>
                    </View>
                  ))}
                </View>

                <View style={styles.marqueeWrap}>
                  {[0, 1, 2].map((rIdx) => {
                    const names = data.topTracks.length
                      ? data.topTracks.map((t) => t.name)
                      : ['旋律漫游', '时光留声', '星河入梦', '年度挚爱']
                    const rowList = Array.from({ length: 8 }, (_, k) => names[(k + rIdx * 2) % names.length])
                    return (
                      <Animated.View
                        key={rIdx}
                        style={[
                          styles.marqueeTrack,
                          { transform: [{ translateX: rIdx % 2 === 1 ? marqueeXRev : marqueeX }] },
                        ]}
                      >
                        {rowList.map((title, ti) => {
                          const lit =
                            activeSource === 'all'
                              ? title === topTrack?.name || title === data.topTracks[1]?.name
                              : data.topTracks.some((t) => t.source === activeSource && t.name === title)
                          return (
                            <Text
                              key={`${rIdx}_${ti}`}
                              size={20}
                              color={lit ? '#FFE57F' : 'rgba(135,165,255,0.3)'}
                              style={{ fontWeight: '900', marginRight: 18 }}
                            >
                              {title}
                            </Text>
                          )
                        })}
                      </Animated.View>
                    )
                  })}
                </View>

                <View style={styles.sourceWrap}>
                  <TouchableOpacity
                    onPress={() => setActiveSource('all')}
                    style={[styles.srcBtn, activeSource === 'all' && styles.srcBtnActive]}
                  >
                    <Text size={11} color={activeSource === 'all' ? '#162048' : '#DCE8FF'} style={{ fontWeight: '700' }}>
                      全部音源
                    </Text>
                  </TouchableOpacity>
                  {data.sources.map((src) => {
                    const active = activeSource === src.source
                    return (
                      <TouchableOpacity
                        key={src.source}
                        onPress={() => setActiveSource(src.source)}
                        style={[styles.srcBtn, active && styles.srcBtnActive]}
                      >
                        <Text size={11} color={active ? '#162048' : '#DCE8FF'} style={{ fontWeight: '700' }}>
                          {src.label} · {src.percent}%
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>
            ) : null}

            {/* P11: CHAPTER 04 DISCOVERY - ACHIEVEMENTS */}
            {item.id === 'achievements' ? (
              <View style={styles.flexCol}>
                <Text size={11} color="#7C3AED" style={styles.eyebrow}>
                  CHAPTER [04] · DISCOVERY
                </Text>
                <Text size={22} color="#241D34" style={{ fontWeight: '800', marginBottom: 14 }}>
                  解锁 {data.achievements.length} 枚年度成就
                </Text>

                <View style={styles.achList}>
                  {data.achievements.map((ach) => (
                    <View key={ach.id} style={styles.achCard}>
                      <View style={[styles.waxSeal, { backgroundColor: ach.accent }]}>
                        <Text size={18} color="#4A2703" style={{ fontWeight: '900' }}>★</Text>
                        <Text size={9} color="#4A2703" style={{ fontWeight: '800' }}>{data.year}</Text>
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                        <Text size={15} color="#241D34" style={{ fontWeight: '800' }}>
                          {ach.title}
                        </Text>
                        <Text size={12} color="#685C80" numberOfLines={2}>
                          {ach.subtitle}
                        </Text>
                        <Text size={11} color="#7C3AED" style={{ fontWeight: '700' }}>
                          {ach.metric}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>

                <View style={styles.ageCard}>
                  <Text size={32} color="#7C3AED" style={{ fontWeight: '900' }}>
                    {data.personality.musicAge}
                    <Text size={13} color="#7C3AED"> 岁</Text>
                  </Text>
                  <View style={{ flex: 1 }}>
                    <Text size={13} color="#241D34" style={{ fontWeight: '800' }}>
                      你的年度音乐年龄
                    </Text>
                    <Text size={11} color="#685C80" style={{ marginTop: 2 }}>
                      {data.personality.musicAgeTag}
                    </Text>
                  </View>
                </View>
              </View>
            ) : null}

            {/* P12: FINALE - PERSONALITY CARD */}
            {item.id === 'finale' ? (
              <View style={styles.flexCol}>
                <Text size={15} color="#241D34" style={{ fontWeight: '800', marginBottom: 10 }}>
                  你的 {data.year} 年度音乐人格
                </Text>

                <View style={styles.personalityCard}>
                  <View style={styles.pTopRow}>
                    <Text size={26} color="#1E1620" style={{ fontWeight: '900', flex: 1 }} numberOfLines={1}>
                      {data.personality.code}-{data.personality.title}
                    </Text>
                    <View style={styles.pSoulPill}>
                      <Text size={11} color="#FFFFFF" style={{ fontWeight: '700' }}>
                        {data.personality.soulColorName}
                      </Text>
                    </View>
                  </View>
                  <Text size={12} color="rgba(30,22,32,0.82)" style={{ fontWeight: '600', marginTop: 4 }}>
                    {data.personality.tagline}
                  </Text>

                  <View style={styles.pDimRow}>
                    {data.personality.dimensions.map((d) => (
                      <Text key={d.label} size={11} color="#FFFFFF" style={{ fontWeight: '700' }}>
                        {d.percent}% {d.label}
                      </Text>
                    ))}
                  </View>

                  <View style={styles.pMidRow}>
                    <View style={styles.pMetricGrid}>
                      <View style={styles.pMetricItem}>
                        <Text size={10} color="rgba(30,22,32,0.7)">音乐年龄</Text>
                        <Text size={16} color="#1E1620" style={{ fontWeight: '800' }}>{data.personality.musicAge} 岁</Text>
                      </View>
                      <View style={styles.pMetricItem}>
                        <Text size={10} color="rgba(30,22,32,0.7)">听歌时长</Text>
                        <Text size={16} color="#1E1620" style={{ fontWeight: '800' }}>{data.totalMinutes} 分钟</Text>
                      </View>
                      <View style={styles.pMetricItem}>
                        <Text size={10} color="rgba(30,22,32,0.7)">听歌首数</Text>
                        <Text size={16} color="#1E1620" style={{ fontWeight: '800' }}>{data.uniqueTracks} 首</Text>
                      </View>
                      <View style={styles.pMetricItem}>
                        <Text size={10} color="rgba(30,22,32,0.7)">活跃天数</Text>
                        <Text size={16} color="#1E1620" style={{ fontWeight: '800' }}>{data.activeDays} 天</Text>
                      </View>
                    </View>
                    <Animated.View style={[styles.pMiniVinyl, { transform: [{ rotate: spinDeg }] }]}>
                      {renderCoverTile(topTrack?.cover, '♫', 4, { width: 76, height: 76, borderRadius: 38, overflow: 'hidden' })}
                      <View style={styles.pMiniHole} />
                    </Animated.View>
                  </View>

                  <View style={styles.pHighlightBlock}>
                    <Text size={10} color="rgba(255,255,255,0.85)">年度歌曲</Text>
                    <Text size={20} color="#FFFFFF" style={{ fontWeight: '900' }} numberOfLines={1}>
                      {topTrack ? topTrack.name : `${data.totalHoursText} 小时热爱`}
                    </Text>
                    <Text size={10} color="rgba(255,255,255,0.85)" style={{ marginTop: 8 }}>年度歌手</Text>
                    <Text size={20} color="#FFFFFF" style={{ fontWeight: '900' }} numberOfLines={1}>
                      {topArtist ? topArtist.name : `${data.uniqueArtists} 位声音挚友`}
                    </Text>
                  </View>

                  <View style={styles.pCardFoot}>
                    <Text size={11} color="#1E1620" style={{ fontWeight: '700' }}>
                      活跃时段：{data.peakPeriodName}（{data.peakHourRange}）
                    </Text>
                  </View>
                </View>

                <View style={styles.finaleBtns}>
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => setPosterVisible(true)}
                    style={[styles.ctaPrimary, { flex: 1 }]}
                  >
                    <Text size={14} color="#FFFFFF" style={{ fontWeight: '800' }}>
                      保存分享海报
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => goToPage(0)}
                    style={styles.ctaSecondary}
                  >
                    <Text size={13} color="#241D34" style={{ fontWeight: '700' }}>
                      再看一遍
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* Bottom swipe up hint */}
            {index < SLIDES.length - 1 ? (
              <TouchableOpacity activeOpacity={0.75} onPress={() => goToPage(index + 1)} style={styles.swipeHint}>
                <Text size={11} color={item.dark ? 'rgba(220,232,255,0.68)' : 'rgba(60,48,88,0.58)'}>
                  {index + 1} / {SLIDES.length} · 上滑继续
                </Text>
              </TouchableOpacity>
            ) : null}
          </Animated.View>
        </View>
      )
    }

    return (
      <RNModal visible={visible} animationType="slide" statusBarTranslucent onRequestClose={handleClose}>
        <View
          style={styles.root}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout
            if (width > 0 && height > 0 && (Math.abs(width - viewport.width) > 1 || Math.abs(height - viewport.height) > 1)) {
              setViewport({ width, height })
            }
          }}
        >
          <StatusBar
            translucent
            backgroundColor="transparent"
            barStyle={currentSlide.dark ? 'light-content' : 'dark-content'}
          />

          {data.hasData ? (
            <FlatList
              ref={flatListRef}
              data={SLIDES}
              keyExtractor={(s) => s.id}
              renderItem={renderSlide}
              pagingEnabled
              showsVerticalScrollIndicator={false}
              snapToInterval={screenH}
              decelerationRate="fast"
              removeClippedSubviews={false}
              getItemLayout={(_d, idx) => ({ length: screenH, offset: screenH * idx, index: idx })}
              onMomentumScrollEnd={handleMomentumEnd}
            />
          ) : (
            <View style={{ flex: 1 }}>
              <GradientCanvas id="empty" grad={SLIDES[0].grad} width={screenW} height={screenH} />
              <View style={[styles.emptyState, { paddingTop: statusbarHeight + 60 }]}>
                <Text size={42} color="#7C3AED" style={{ fontWeight: '900' }}>
                  {selectedYear}
                </Text>
                <Text size={18} color="#241D34" style={{ fontWeight: '800', marginTop: 10 }}>
                  这一年还没有留下听歌足迹
                </Text>
                <Text size={13} color="#685C80" style={{ textAlign: 'center', marginTop: 8, lineHeight: 20 }}>
                  播放歌曲满 30 秒，或通过 WebDAV 同步电脑端听歌档案后，即可解锁你的专属动态年度报告。
                </Text>
                <TouchableOpacity onPress={handleClose} style={[styles.ctaPrimary, { marginTop: 22 }]}>
                  <Text size={14} color="#FFFFFF" style={{ fontWeight: '700' }}>
                    返回听歌
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Top Floating Controls */}
          <View style={[styles.topOverlay, { paddingTop: statusbarHeight + 8 }]} pointerEvents="box-none">
            <View style={styles.topRow}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={cycleYear}
                style={[styles.glassPill, { borderColor: currentSlide.dark ? 'rgba(255,255,255,0.22)' : 'rgba(120,100,170,0.22)' }]}
              >
                <Text size={12} color={topBarInk} style={{ fontWeight: '800' }}>
                  {selectedYear} 年报{availableYears.length > 1 ? ' ▾' : ''}
                </Text>
              </TouchableOpacity>

              <View style={styles.topRightRow}>
                {bgmName ? (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={handleToggleBgm}
                    style={[styles.glassPill, { maxWidth: 148, borderColor: currentSlide.dark ? 'rgba(255,255,255,0.22)' : 'rgba(120,100,170,0.22)' }]}
                  >
                    <Animated.View style={isPlay ? { transform: [{ rotate: spinDeg }] } : undefined}>
                      <Text size={12} color={topBarInk}>♫</Text>
                    </Animated.View>
                    <Text size={11} color={topBarInk} numberOfLines={1} style={{ marginLeft: 5, flexShrink: 1 }}>
                      {isPlay ? bgmName : '已静音'}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  hitSlop={HIT_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel="关闭年度报告"
                  onPress={handleClose}
                  style={[styles.closeCircle, { borderColor: currentSlide.dark ? 'rgba(255,255,255,0.24)' : 'rgba(120,100,170,0.24)' }]}
                >
                  <Icon name="close" size={13} color={topBarInk} />
                </TouchableOpacity>
              </View>
            </View>

            {/* 12-segment progress bar */}
            {data.hasData ? (
              <View style={styles.progressTrack}>
                {SLIDES.map((s, idx) => (
                  <View
                    key={s.id}
                    style={[
                      styles.progressSeg,
                      {
                        backgroundColor:
                          idx <= pageIndex
                            ? currentSlide.dark
                              ? '#FFE57F'
                              : '#7C3AED'
                            : currentSlide.dark
                              ? 'rgba(255,255,255,0.22)'
                              : 'rgba(124,58,237,0.18)',
                      },
                    ]}
                  />
                ))}
              </View>
            ) : null}
          </View>

          <AnnualPosterModal visible={posterVisible} data={data} onClose={() => setPosterVisible(false)} />
        </View>
      </RNModal>
    )
  }
)

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#121024' },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  glassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  closeCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    flexDirection: 'row',
    gap: 4,
  },
  progressSeg: {
    flex: 1,
    height: 3,
    borderRadius: 2,
  },
  slideInner: {
    flex: 1,
    paddingHorizontal: 22,
    paddingBottom: 24,
  },
  centerFlex: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flexCol: {
    flex: 1,
  },
  eyebrow: {
    fontWeight: '800',
    letterSpacing: 1.8,
    marginBottom: 4,
  },
  collageStrip: {
    width: '120%',
    height: 92,
    overflow: 'hidden',
    transform: [{ rotate: '-6deg' }],
    marginBottom: 24,
  },
  collageRow: {
    flexDirection: 'row',
    gap: 10,
  },
  collageCardWrap: {
    width: 78,
    height: 78,
    borderRadius: 14,
    overflow: 'hidden',
  },
  collageTile: {
    width: 78,
    height: 78,
    borderRadius: 14,
    overflow: 'hidden',
  },
  yearBadgePill: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(124,58,237,0.12)',
  },
  coverTitle: {
    fontWeight: '900',
    textAlign: 'center',
    lineHeight: 44,
    marginTop: 14,
  },
  chapterBox: {
    width: '100%',
    maxWidth: 270,
    marginTop: 22,
    gap: 8,
  },
  chapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.58)',
  },
  ctaPrimary: {
    height: 46,
    paddingHorizontal: 28,
    borderRadius: 23,
    backgroundColor: '#8C5CF6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaSecondary: {
    height: 46,
    paddingHorizontal: 20,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  vinylArcRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    marginBottom: 26,
  },
  arcDiscWrap: {
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.78)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  arcHole: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(255,255,255,0.88)',
  },
  bigCount: {
    fontWeight: '900',
    lineHeight: 84,
    marginVertical: 8,
    fontVariant: ['tabular-nums'],
  },
  softPill: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 99,
    backgroundColor: 'rgba(124,58,237,0.12)',
  },
  factsBox: {
    marginTop: 24,
    paddingHorizontal: 10,
  },
  heatGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    padding: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.62)',
    gap: 8,
  },
  heatMonthCell: {
    width: '30.5%',
  },
  heatDotsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
  },
  heatDot: {
    width: 8,
    height: 8,
    borderRadius: 2,
  },
  journalWrap: {
    marginTop: 14,
    gap: 8,
    transform: [{ rotate: '-1.2deg' }],
  },
  journalLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(130,110,170,0.28)',
  },
  monthTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
  },
  tapePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.82)',
  },
  tapeCover: {
    width: 20,
    height: 20,
    borderRadius: 5,
  },
  stampStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  postageStamp: {
    width: 224,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    borderStyle: 'dashed',
    borderColor: '#F3D2B3',
  },
  stampImg: {
    width: 194,
    height: 194,
    borderRadius: 6,
    overflow: 'hidden',
  },
  seasonRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 26,
  },
  seasonCard: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
  },
  rhythmCard: {
    height: 210,
    borderRadius: 18,
    paddingHorizontal: 10,
    paddingTop: 18,
    paddingBottom: 10,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(160,190,255,0.2)',
  },
  rhythmBars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
  },
  hourBarCol: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
  },
  hourTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
    marginBottom: 6,
  },
  hourStem: {
    width: 3,
    borderRadius: 2,
    alignItems: 'center',
  },
  hourDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E2EEFF',
    marginTop: -3,
  },
  nightHighlight: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(180,200,255,0.22)',
  },
  nightThumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
    overflow: 'hidden',
  },
  artistHaloOuter: {
    marginTop: 16,
    padding: 8,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.52)',
  },
  artistBigAvatar: {
    width: 158,
    height: 158,
    borderRadius: 79,
    overflow: 'hidden',
    borderWidth: 4,
    borderColor: '#FFFFFF',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
  },
  statChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.68)',
  },
  pendantStage: {
    height: 148,
    marginBottom: 10,
    alignItems: 'center',
  },
  pendantRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  pendantCol: {
    alignItems: 'center',
    gap: 4,
  },
  pendantBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 99,
    backgroundColor: '#DF8E79',
  },
  artistListBox: {
    gap: 8,
  },
  artistListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.66)',
  },
  bigVinylWrap: {
    width: 196,
    height: 196,
    borderRadius: 98,
    borderWidth: 5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  bigVinylImg: {
    width: 196,
    height: 196,
    borderRadius: 98,
    overflow: 'hidden',
  },
  bigVinylCenter: {
    position: 'absolute',
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 9,
    borderColor: 'rgba(30,22,50,0.32)',
  },
  songInfoWrap: {
    width: '100%',
    alignItems: 'center',
    marginTop: 22,
  },
  threeGrid: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    marginTop: 16,
  },
  threeBox: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.65)',
    alignItems: 'center',
  },
  top10Container: {
    flex: 1,
    flexDirection: 'row',
    position: 'relative',
  },
  top10Col: {
    flex: 1,
    paddingRight: 64,
    gap: 5,
  },
  top10Item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5.5,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.62)',
  },
  sideDiscCol: {
    position: 'absolute',
    right: -34,
    top: 8,
    bottom: 24,
    width: 88,
    justifyContent: 'space-around',
  },
  sideDiscWrap: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.88)',
    overflow: 'hidden',
  },
  sideDiscImg: {
    width: 82,
    height: 82,
    borderRadius: 41,
    overflow: 'hidden',
  },
  kwWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 18,
  },
  kwChip: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(255,232,168,0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,220,138,0.3)',
  },
  kwChipMain: {
    backgroundColor: 'rgba(255,212,120,0.24)',
  },
  marqueeWrap: {
    marginHorizontal: -22,
    paddingVertical: 14,
    gap: 10,
    overflow: 'hidden',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(160,190,255,0.18)',
  },
  marqueeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sourceWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 'auto',
    marginBottom: 26,
  },
  srcBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(160,190,255,0.32)',
  },
  srcBtnActive: {
    backgroundColor: '#FFE57F',
    borderColor: '#FFE57F',
  },
  achList: {
    flex: 1,
    justifyContent: 'center',
    gap: 12,
  },
  achCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 13,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.76)',
  },
  waxSeal: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(124,58,237,0.12)',
    marginBottom: 26,
  },
  personalityCard: {
    flex: 1,
    borderRadius: 24,
    padding: 18,
    backgroundColor: '#F57343',
    justifyContent: 'space-between',
  },
  pTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pSoulPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  pDimRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.3)',
  },
  pMidRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  pMetricGrid: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  pMetricItem: {
    width: '45%',
    gap: 2,
  },
  pMiniVinyl: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 5,
    borderColor: '#1E1824',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pMiniHole: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FFF5EE',
  },
  pHighlightBlock: {
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  pCardFoot: {
    paddingTop: 6,
  },
  finaleBtns: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
    marginBottom: 8,
  },
  swipeHint: {
    position: 'absolute',
    bottom: 12,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
})
