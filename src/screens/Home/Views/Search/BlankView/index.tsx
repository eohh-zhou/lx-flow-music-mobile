import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import { useFlowColors } from '@/theme/flow'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useSettingValue } from '@/store/setting/hook'
import { useWindowSize } from '@/utils/hooks'
import { playOnlineList } from '@/core/list'
import { toast } from '@/utils/tools'
import {
  buildFallbackDiscoveryCharts,
  buildGuessYouLikePage,
  collectLocalTasteKeywords,
  fetchSearchDiscoveryCharts,
  getCachedSearchDiscovery,
  type SearchDiscoveryChart,
} from '@/core/search/discovery'
import HistorySearch, { type HistorySearchType } from './HistorySearch'

interface BlankViewProps {
  onSearch: (keyword: string) => void
}
type Source = LX.OnlineSource | 'all'

export interface BlankViewType {
  show: (source: Source) => void
}

const RANK_HIGHLIGHT_COLOR = '#E84545'

export default forwardRef<BlankViewType, BlankViewProps>(({ onSearch }, ref) => {
  const [visible, setVisible] = useState(true)
  const historySearchRef = useRef<HistorySearchType>(null)
  const chartsScrollRef = useRef<ScrollView>(null)
  const pendingShowRef = useRef(false)
  const activeSourceRef = useRef<Source>('all')
  const hasExplicitSourceRef = useRef(false)
  const requestTokenRef = useRef(0)
  const isShowHistorySearch = useSettingValue('search.isShowHistorySearch')
  const c = useFlowColors()
  const { width: winWidth } = useWindowSize()

  const initialCache = getCachedSearchDiscovery('all')
  const [activeSource, setActiveSource] = useState<Source>('all')
  const [hotWords, setHotWords] = useState<string[]>(() => initialCache?.hotWords ?? [])
  const [charts, setCharts] = useState<SearchDiscoveryChart[]>(
    () => initialCache?.charts ?? buildFallbackDiscoveryCharts('all')
  )
  const [loadingCharts, setLoadingCharts] = useState(!initialCache)
  const [historyWords, setHistoryWords] = useState<string[]>([])
  const [tasteWords, setTasteWords] = useState<string[]>(() => collectLocalTasteKeywords(16))
  const [guessPage, setGuessPage] = useState(0)

  const refreshDiscovery = useCallback((source: Source, force = false) => {
    const token = ++requestTokenRef.current
    const prevSource = activeSourceRef.current
    activeSourceRef.current = source
    setActiveSource(source)
    setTasteWords(collectLocalTasteKeywords(16))
    if (prevSource !== source) {
      setGuessPage(0)
      chartsScrollRef.current?.scrollTo({ x: 0, animated: false })
    }

    const cached = !force ? getCachedSearchDiscovery(source) : null
    if (cached) {
      setHotWords(cached.hotWords)
      setCharts(cached.charts)
      setLoadingCharts(false)
      return
    }

    if (prevSource !== source) {
      setCharts(buildFallbackDiscoveryCharts(source))
    }
    setLoadingCharts(true)

    void fetchSearchDiscoveryCharts(source, force)
      .then((snapshot) => {
        if (requestTokenRef.current !== token) return
        setHotWords(snapshot.hotWords)
        setCharts(snapshot.charts)
      })
      .finally(() => {
        if (requestTokenRef.current === token) {
          setLoadingCharts(false)
        }
      })
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!hasExplicitSourceRef.current) {
        refreshDiscovery(activeSourceRef.current, false)
      }
    }, 80)
    return () => clearTimeout(timer)
  }, [refreshDiscovery])

  useEffect(() => {
    if (!visible || !pendingShowRef.current) return
    pendingShowRef.current = false
    historySearchRef.current?.show()
    refreshDiscovery(activeSourceRef.current, false)
  }, [visible, refreshDiscovery])

  useImperativeHandle(
    ref,
    () => ({
      show(source) {
        hasExplicitSourceRef.current = true
        const nextSource = source ?? activeSourceRef.current
        if (visible) {
          historySearchRef.current?.show()
          refreshDiscovery(nextSource, false)
        } else {
          activeSourceRef.current = nextSource
          pendingShowRef.current = true
          setVisible(true)
        }
      },
    }),
    [visible, refreshDiscovery]
  )

  const guessWords = useMemo(
    () =>
      buildGuessYouLikePage({
        tasteWords,
        hotWords,
        historyWords,
        page: guessPage,
        pageSize: 6,
        preferHotFirst: activeSource !== 'all',
      }),
    [tasteWords, hotWords, historyWords, guessPage, activeSource]
  )

  const handlePlayChart = useCallback((chart: SearchDiscoveryChart) => {
    if (!chart.playableTracks?.length) return
    toast(`开始播放「${chart.title}」`)
    void playOnlineList(`search_chart_${chart.id}`, chart.playableTracks, 0)
  }, [])

  const cardWidth = Math.min(Math.round(winWidth * 0.78), 320)
  const cardBg = c.dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.92)'

  if (!visible) return null

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scrollContent}
    >
      {/* 1. Search History pinned at the very top */}
      {isShowHistorySearch ? (
        <HistorySearch
          ref={historySearchRef}
          onSearch={onSearch}
          onHistoryLoaded={setHistoryWords}
        />
      ) : null}

      {/* 2. NetEase-style 2-column "猜你喜欢" with refresh */}
      <View style={styles.guessSection}>
        <View style={styles.guessHeader}>
          <Text size={15} color={c.text} style={styles.sectionTitle}>
            猜你喜欢
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="换一批猜你喜欢"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => setGuessPage((p) => p + 1)}
            style={styles.refreshBtn}
          >
            <SvgIcon name="refresh" rawSize={16} color={c.muted} />
          </TouchableOpacity>
        </View>

        <View style={styles.guessGrid}>
          {guessWords.map((word) => (
            <TouchableOpacity
              key={word}
              activeOpacity={0.72}
              accessibilityRole="button"
              accessibilityLabel={`搜索 ${word}`}
              onPress={() => onSearch(word)}
              style={styles.guessItem}
            >
              <Text size={14} color={c.text} numberOfLines={1}>
                {word}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* 3. NetEase-style horizontal swipeable ranked chart cards */}
      <View style={styles.chartsSection}>
          <ScrollView
            ref={chartsScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={cardWidth + 12}
            snapToAlignment="start"
            contentContainerStyle={styles.chartsRow}
          >
            {charts.map((chart, chartIndex) => (
              <View
                key={chart.id}
                style={[
                  styles.chartCard,
                  {
                    width: cardWidth,
                    backgroundColor: cardBg,
                    borderColor: c.glassLine,
                  },
                ]}
              >
                <View style={[styles.chartCardHeader, { borderBottomColor: c.glassLine }]}>
                  <Text size={16.5} color={c.text} style={styles.chartCardTitle} numberOfLines={1}>
                    {chart.title}
                  </Text>
                  {chart.playableTracks?.length ? (
                    <TouchableOpacity
                      activeOpacity={0.78}
                      accessibilityRole="button"
                      accessibilityLabel={`播放${chart.title}`}
                      onPress={() => handlePlayChart(chart)}
                      style={[
                        styles.playPill,
                        {
                          backgroundColor: c.dark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.06)',
                        },
                      ]}
                    >
                      <Icon name="play" rawSize={10} color={c.text} />
                      <Text size={11.5} color={c.text} style={styles.playPillText}>
                        播放
                      </Text>
                    </TouchableOpacity>
                  ) : loadingCharts && chartIndex === 0 ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : null}
                </View>

                <View style={styles.chartList}>
                  {chart.items.map((item, idx) => {
                    const isTopThree = idx < 3
                    return (
                      <TouchableOpacity
                        key={item.id}
                        activeOpacity={0.72}
                        accessibilityRole="button"
                        accessibilityLabel={`搜索 ${item.keyword}`}
                        onPress={() => onSearch(item.keyword)}
                        style={styles.chartRow}
                      >
                        <Text
                          size={14}
                          color={isTopThree ? RANK_HIGHLIGHT_COLOR : c.muted}
                          style={[styles.rankNum, isTopThree && styles.rankNumTop]}
                        >
                          {idx + 1}
                        </Text>

                        <View style={styles.chartTextWrap}>
                          <Text
                            size={14}
                            color={c.text}
                            numberOfLines={1}
                            style={[styles.chartKeyword, isTopThree && styles.chartKeywordTop]}
                          >
                            {item.keyword}
                          </Text>
                          {item.subtext ? (
                            <Text size={11.5} color={c.muted} numberOfLines={1} style={styles.chartSubtext}>
                              {item.subtext}
                            </Text>
                          ) : null}
                        </View>

                        {item.badge ? (
                          <View
                            style={[
                              styles.badge,
                              {
                                backgroundColor:
                                  item.badge === '爆' ? '#E84545' : '#FF7A45',
                              },
                            ]}
                          >
                            <Text size={10} color="#FFFFFF" style={styles.badgeText}>
                              {item.badge}
                            </Text>
                          </View>
                        ) : null}
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </View>
            ))}
          </ScrollView>
      </View>
    </ScrollView>
  )
})

const styles = StyleSheet.create({
  scrollContent: {
    paddingBottom: 96,
  },
  welcome: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guessSection: {
    paddingHorizontal: 18,
    paddingTop: 2,
    paddingBottom: 16,
  },
  guessHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionTitle: {
    fontWeight: '700',
  },
  refreshBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guessGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 14,
    columnGap: 14,
  },
  guessItem: {
    width: '47%',
    paddingVertical: 2,
  },
  chartsSection: {
    paddingTop: 4,
  },
  chartsRow: {
    paddingHorizontal: 18,
    gap: 12,
    paddingBottom: 8,
  },
  chartCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  chartCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingBottom: 12,
    marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chartCardTitle: {
    fontWeight: '700',
  },
  playPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  playPillText: {
    fontWeight: '600',
  },
  chartList: {
    gap: 2,
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    gap: 10,
  },
  rankNum: {
    width: 22,
    textAlign: 'center',
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  rankNumTop: {
    fontWeight: '800',
  },
  chartTextWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  chartKeyword: {
    flexShrink: 1,
    fontWeight: '400',
  },
  chartKeywordTop: {
    fontWeight: '600',
  },
  chartSubtext: {
    flexShrink: 2,
  },
  badge: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  badgeText: {
    fontWeight: '700',
  },
})
