import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import FlowArtwork from '@/components/common/FlowArtwork'
import PlayingIcon from '@/components/common/PlayingIcon'
import { setNavActiveId } from '@/core/common'
import { playOnlineList } from '@/core/list'
import { addTempPlayList } from '@/core/player/tempPlayList'
import { useFlowColors } from '@/theme/flow'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { type NAV_ID_Type } from '@/config/constant'
import { getPlayHistory } from '@/utils/data'
import { toast } from '@/utils/tools'
import {
  getPreviewRecommendations,
  getRecommendationState,
  hydrateRecommendations,
  onRecommendationChange,
  saveRecommendationBatch,
} from '@/core/recommendation/store'
import { generateLxRecommendations } from '@/core/recommendation/service'
import type { RankedRecommendation } from '@/core/recommendation/algorithm'

export default () => {
  const c = useFlowColors()
  const playingMusic = usePlayerMusicInfo()
  const go = (id: NAV_ID_Type) => () => setNavActiveId(id)

  const [recentTracks, setRecentTracks] = useState<LX.Music.MusicInfoOnline[]>([])
  const [recPreview, setRecPreview] = useState<RankedRecommendation[]>(() => getPreviewRecommendations(5))
  const [generating, setGenerating] = useState(false)

  const loadRecent = useCallback(() => {
    void getPlayHistory()
      .then((history) => {
        const seen = new Set<string>()
        const unique: LX.Music.MusicInfoOnline[] = []
        for (const item of history || []) {
          const info = item?.musicInfo
          if (!info?.id || seen.has(info.id)) continue
          seen.add(info.id)
          unique.push(info as LX.Music.MusicInfoOnline)
          if (unique.length >= 10) break
        }
        setRecentTracks(unique)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    loadRecent()
    void hydrateRecommendations().then(() => {
      setRecPreview(getPreviewRecommendations(5))
    })
    const offRec = onRecommendationChange(() => {
      setRecPreview(getPreviewRecommendations(5))
    })
    const onHistory = () => loadRecent()
    global.app_event.on('playHistoryUpdated', onHistory)
    return () => {
      offRec()
      global.app_event.off('playHistoryUpdated', onHistory)
    }
  }, [loadRecent])

  const handleQuickGenerate = async () => {
    if (generating) return
    setGenerating(true)
    try {
      const prefs = getRecommendationState().prefs
      const batch = await generateLxRecommendations({
        sources: prefs.sources,
        variety: prefs.variety,
        avoidRecent: prefs.avoidRecent,
        selectedPlaylistIds: prefs.selectedPlaylistIds,
        customHint: prefs.customHint,
      })
      saveRecommendationBatch('lx', batch)
      toast(batch.items.length ? `已为你推荐 ${batch.items.length} 首歌曲` : '暂未找到新的推荐曲目')
    } catch (err: any) {
      toast(err?.message || '推荐生成失败，请稍后重试')
    } finally {
      setGenerating(false)
    }
  }

  const handlePlayRecent = (index: number) => {
    if (!recentTracks.length) return
    void playOnlineList('discovery_recent', recentTracks, index)
  }

  const handlePlayRec = (index: number) => {
    const full = getRecommendationState().lx?.items ?? recPreview
    const musics = full.map((item) => item.musicInfo)
    if (!musics.length) return
    void playOnlineList('recommendations_lx', musics, index)
  }

  return (
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.page}>
      <View style={styles.intro}>
        <Text size={23} color={c.text} style={styles.title}>
          今天，听点什么
        </Text>
        <Text size={12} color={c.muted} style={{ marginTop: 4 }}>
          从你常听的旋律出发，发现新的心动
        </Text>
      </View>

      {/* 快捷入口（去重且直达核心功能） */}
      <View style={styles.quickActions}>
        {([
          ['nav_recommendations', '为你推荐', 'svg:sparkles'],
          ['nav_daily_rec', '每日推荐', 'music_time'],
          ['nav_bilibili', 'B站音乐', 'svg:bilibili'],
          ['nav_top', '排行榜', 'leaderboard'],
          ['nav_songlist', '歌单广场', 'album'],
        ] as const).map(([id, title, icon]) => (
          <TouchableOpacity key={id} accessibilityRole="button" onPress={go(id)} style={styles.quickAction}>
            <View style={[styles.quickIcon, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
              {icon.startsWith('svg:') ? (
                <SvgIcon name={icon.replace('svg:', '')} size={20} color={c.accent} />
              ) : (
                <Icon name={icon} rawSize={20} color={c.accent} />
              )}
            </View>
            <Text size={11} color={c.text} style={{ fontWeight: '500' }}>
              {title}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* 继续收听（横向真实听歌记录） */}
      {recentTracks.length > 0 ? (
        <View style={{ marginTop: 6 }}>
          <View style={styles.sectionHeading}>
            <Text size={18} color={c.text} style={styles.title}>
              继续收听
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={go('nav_play_history')}
              style={styles.more}
            >
              <Text size={12} color={c.muted}>
                全部记录
              </Text>
              <Icon name="chevron-right" color={c.muted} />
            </TouchableOpacity>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.recentScroll}
          >
            {recentTracks.map((track, idx) => {
              const isPlaying = playingMusic.id === track.id
              return (
                <TouchableOpacity
                  key={track.id}
                  activeOpacity={0.8}
                  onPress={() => handlePlayRecent(idx)}
                  style={[styles.recentCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}
                >
                  <View style={styles.recentCoverWrap}>
                    <Image url={track.meta?.picUrl} style={styles.recentCover} />
                    {isPlaying ? (
                      <View style={styles.playingMask}>
                        <PlayingIcon color="#FFFFFF" />
                      </View>
                    ) : null}
                  </View>
                  <Text
                    size={12}
                    numberOfLines={1}
                    color={isPlaying ? c.accent : c.text}
                    style={{ fontWeight: '700', marginTop: 7 }}
                  >
                    {track.name}
                  </Text>
                  <Text size={10} numberOfLines={1} color={c.muted} style={{ marginTop: 2 }}>
                    {track.singer || '未知歌手'}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        </View>
      ) : null}

      {/* 为你推荐实时预览卡 */}
      <View style={{ marginTop: 10 }}>
        <View style={styles.sectionHeading}>
          <Text size={18} color={c.text} style={styles.title}>
            为你推荐
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={go('nav_recommendations')}
            style={styles.more}
          >
            <Text size={12} color={c.accent} style={{ fontWeight: '600' }}>
              LX & AI 完整推荐
            </Text>
            <Icon name="chevron-right" color={c.accent} />
          </TouchableOpacity>
        </View>

        <View style={[styles.recCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
          {recPreview.length > 0 ? (
            <>
              {recPreview.map((item, idx) => {
                const info = item.musicInfo
                const isPlaying = playingMusic.id === info.id
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.recRow,
                      { borderTopColor: idx === 0 ? 'transparent' : c.line },
                    ]}
                  >
                    <TouchableOpacity
                      onPress={() => handlePlayRec(idx)}
                      style={styles.recRowMain}
                      activeOpacity={0.75}
                    >
                      <View style={styles.recThumbWrap}>
                        <Image url={info.meta.picUrl} style={styles.recThumb} />
                        {isPlaying ? (
                          <View style={styles.playingMask}>
                            <PlayingIcon color="#FFFFFF" />
                          </View>
                        ) : null}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          size={13}
                          numberOfLines={1}
                          color={isPlaying ? c.accent : c.text}
                          style={{ fontWeight: '700' }}
                        >
                          {info.name}
                        </Text>
                        <Text size={11} numberOfLines={1} color={c.muted} style={{ marginTop: 2 }}>
                          {info.singer} · {item.reason}
                        </Text>
                      </View>
                    </TouchableOpacity>
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={`插队播放 ${info.name}`}
                      onPress={() => {
                        addTempPlayList([{ listId: 'recommendations_lx', musicInfo: info, isTop: true }])
                        toast(`《${info.name}》已加入下一首播放`)
                      }}
                      style={styles.recQueueBtn}
                    >
                      <SvgIcon name="queue" size={15} color={c.muted} />
                    </TouchableOpacity>
                  </View>
                )
              })}
              <View style={[styles.recFooter, { borderTopColor: c.line }]}>
                <TouchableOpacity
                  onPress={() => handlePlayRec(0)}
                  style={[styles.recFooterBtn, { backgroundColor: c.accent }]}
                >
                  <Icon name="play" size={11} color={c.onAccent} />
                  <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
                    播放推荐歌单
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={generating}
                  onPress={() => {
                    void handleQuickGenerate()
                  }}
                  style={[styles.recFooterBtn, { backgroundColor: c.card }]}
                >
                  {generating ? (
                    <ActivityIndicator size="small" color={c.accent} />
                  ) : (
                    <Text size={12} color={c.text} style={{ fontWeight: '600' }}>
                      换一批
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <View style={styles.recEmpty}>
              <View style={[styles.recEmptyIcon, { backgroundColor: c.accentSoft }]}>
                <SvgIcon name="sparkles" size={24} color={c.accent} />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text size={15} color={c.text} style={styles.title}>
                  智能发现还没收进歌单的好歌
                </Text>
                <Text size={11} color={c.muted} style={{ lineHeight: 16 }}>
                  结合你的曲库与听歌时长，支持 LX 本地引擎与 AI 策展
                </Text>
              </View>
              <TouchableOpacity
                disabled={generating}
                onPress={() => {
                  void handleQuickGenerate()
                }}
                style={[styles.genPill, { backgroundColor: c.accent }]}
              >
                {generating ? (
                  <ActivityIndicator size="small" color={c.onAccent} />
                ) : (
                  <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
                    立即生成
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </View>
      </View>

      {/* 精选发现双卡 */}
      <View style={[styles.sectionHeading, { marginTop: 12 }]}>
        <Text size={18} color={c.text} style={styles.title}>
          探索曲库
        </Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="更多在线音乐" onPress={go('nav_online')} style={styles.more}>
          <Text size={12} color={c.muted}>
            更多
          </Text>
          <Icon name="chevron-right" color={c.muted} />
        </TouchableOpacity>
      </View>
      <View style={styles.featured}>
        {([
          ['nav_songlist', 'rose', '精选歌单', '按心情与流派挑歌', '歌单广场'],
          ['nav_bilibili', 'night', 'B 站音乐', '免登直连 · 收藏夹导入', 'ACG / 现场 / 翻唱'],
        ] as const).map(([id, variant, title, subtitle, label]) => (
          <TouchableOpacity
            key={id}
            accessibilityRole="button"
            accessibilityLabel={title}
            onPress={go(id)}
            activeOpacity={0.85}
            style={styles.feature}
          >
            <View style={styles.artwork}>
              <FlowArtwork variant={variant} />
              <View style={styles.artText}>
                <Text size={10} color="#FFFFFF" style={{ letterSpacing: 0.6, opacity: 0.85 }}>
                  {label}
                </Text>
                <Text size={18} color="#FFFFFF" style={[styles.title, { marginTop: 8 }]}>
                  {title}
                </Text>
              </View>
              <View style={styles.playCircle}>
                <Icon name="chevron-right" rawSize={18} color="#FFFFFF" />
              </View>
            </View>
            <Text size={11} color={c.muted} style={{ marginTop: 7, marginLeft: 2 }}>
              {subtitle}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  page: { paddingTop: 6, paddingBottom: 36 },
  title: { fontWeight: '700' },
  intro: { paddingHorizontal: 20, paddingTop: 4 },
  quickActions: {
    flexDirection: 'row',
    marginHorizontal: 12,
    marginTop: 16,
    marginBottom: 4,
  },
  quickAction: { flex: 1, alignItems: 'center', gap: 7, minHeight: 70 },
  quickIcon: {
    width: 44,
    height: 44,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeading: {
    marginHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    marginBottom: 6,
  },
  more: { minHeight: 40, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', gap: 2 },
  recentScroll: {
    paddingHorizontal: 20,
    gap: 10,
  },
  recentCard: {
    width: 112,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
  },
  recentCoverWrap: {
    width: 96,
    height: 96,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  recentCover: {
    width: 96,
    height: 96,
    borderRadius: 10,
  },
  playingMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,12,16,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recCard: {
    marginHorizontal: 20,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  recRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  recRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  recThumbWrap: {
    width: 42,
    height: 42,
    borderRadius: 9,
    overflow: 'hidden',
    position: 'relative',
  },
  recThumb: {
    width: 42,
    height: 42,
    borderRadius: 9,
  },
  recQueueBtn: {
    width: 40,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recFooter: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 10,
    paddingBottom: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  recFooterBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  recEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  recEmptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  genPill: {
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featured: { paddingHorizontal: 20, flexDirection: 'row', gap: 12 },
  feature: { flex: 1 },
  artwork: { height: 124, borderRadius: 18, overflow: 'hidden' },
  artText: { position: 'absolute', top: 15, left: 14, right: 10 },
  playCircle: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    height: 28,
    width: 28,
    borderRadius: 14,
    backgroundColor: '#FFFFFF30',
    alignItems: 'center',
    justifyContent: 'center',
  },
})
