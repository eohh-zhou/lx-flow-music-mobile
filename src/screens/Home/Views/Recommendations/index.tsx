import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Modal as RNModal,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import { Icon } from '@/components/common/Icon'
import { SvgIcon } from '@/components/common/SvgIcon'
import PlayingIcon from '@/components/common/PlayingIcon'
import MusicAddModal, { type MusicAddModalType } from '@/components/MusicAddModal'
import { useFlowColors } from '@/theme/flow'
import { usePlayerMusicInfo } from '@/store/player/hook'
import listState from '@/store/list/state'
import { LIST_IDS } from '@/config/constant'
import { addListMusics, overwriteListMusics, playOnlineList, setTempList } from '@/core/list'
import { addTempPlayList } from '@/core/player/tempPlayList'
import settingState from '@/store/setting/state'
import playerState from '@/store/player/state'
import { toast } from '@/utils/tools'
import {
  clearBlockedRecommendations,
  dismissRecommendation,
  getRecommendationState,
  hydrateRecommendations,
  onRecommendationChange,
  saveRecommendationBatch,
  undoDismissRecommendation,
  updateAiConfig,
  updateRecommendationPrefs,
  type RecommendationMode,
} from '@/core/recommendation/store'
import {
  generateAiRecommendations,
  generateLxRecommendations,
  testAiConnection,
} from '@/core/recommendation/service'
import type {
  DismissResult,
  RankedRecommendation,
  RecommendationSource,
  RecommendationVariety,
} from '@/core/recommendation/algorithm'

const SOURCE_OPTIONS: Array<{ id: RecommendationSource; label: string }> = [
  { id: 'wy', label: '网易云' },
  { id: 'tx', label: 'QQ音乐' },
  { id: 'bili', label: 'B站' },
]

const VARIETY_OPTIONS: Array<{ id: RecommendationVariety; label: string }> = [
  { id: 'familiar', label: '贴合口味' },
  { id: 'balanced', label: '均衡发现' },
  { id: 'explore', label: '拓宽视野' },
]

const SOURCE_TAG: Record<string, string> = {
  wy: '网易云',
  tx: 'QQ',
  bili: 'B站',
  kw: '酷我',
  kg: '酷狗',
  mg: '咪咕',
}

const formatUpdated = (ts?: number): string => {
  if (!ts) return ''
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 60000))
  if (diff < 1) return '刚刚更新'
  if (diff < 60) return `${diff} 分钟前更新`
  const h = Math.floor(diff / 60)
  if (h < 24) return `${h} 小时前更新`
  return `${Math.floor(h / 24)} 天前更新`
}

export default memo(() => {
  const c = useFlowColors()
  const playingMusic = usePlayerMusicInfo()
  const addModalRef = useRef<MusicAddModalType>(null)

  const [mode, setMode] = useState<RecommendationMode>('lx')
  const [storeState, setStoreState] = useState(() => getRecommendationState())
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [aiPanelExpanded, setAiPanelExpanded] = useState(true)
  const [showPlaylistPicker, setShowPlaylistPicker] = useState(false)
  const [showAiConfigModal, setShowAiConfigModal] = useState(false)
  const [testingAi, setTestingAi] = useState(false)

  // AI 配置草稿
  const [draftBaseUrl, setDraftBaseUrl] = useState(storeState.aiConfig.baseUrl)
  const [draftModel, setDraftModel] = useState(storeState.aiConfig.model)
  const [draftApiKey, setDraftApiKey] = useState(storeState.aiConfig.apiKey)

  // 撤销不感兴趣条
  const [undoInfo, setUndoInfo] = useState<{ mode: RecommendationMode; result: DismissResult } | null>(null)
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    void hydrateRecommendations()
    const off = onRecommendationChange(() => {
      const next = getRecommendationState()
      setStoreState(next)
    })
    return () => {
      off()
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    }
  }, [])

  const batch = mode === 'lx' ? storeState.lx : storeState.ai
  const items = batch?.items ?? []
  const blockedCount = Object.keys(storeState.blocked).length
  const listKey = `recommendations_${mode}`

  const allSelectableLists = useMemo(() => {
    return [
      { id: LIST_IDS.LOVE, name: '我喜欢' },
      { id: LIST_IDS.DEFAULT, name: '试听列表' },
      ...listState.userList.map((u) => ({ id: u.id, name: u.name })),
    ]
  }, [listState.userList.length])

  const syncTempQueueIfPlayingThis = useCallback(
    (nextItems: RankedRecommendation[]) => {
      if (playerState.playInfo.playerListId === LIST_IDS.TEMP && listState.tempListMeta.id === listKey) {
        const musics = nextItems.map((i) => i.musicInfo)
        void overwriteListMusics(LIST_IDS.TEMP, musics)
        void setTempList(listKey, musics)
      }
    },
    [listKey]
  )

  const handleToggleSource = (src: RecommendationSource) => {
    const cur = storeState.prefs.sources
    if (cur.includes(src)) {
      if (cur.length === 1) {
        toast('至少保留一个音乐平台')
        return
      }
      updateRecommendationPrefs({ sources: cur.filter((s) => s !== src) })
    } else {
      updateRecommendationPrefs({ sources: [...cur, src] })
    }
  }

  const handleTogglePlaylist = (id: string) => {
    const cur = storeState.prefs.selectedPlaylistIds
    if (cur.includes(id)) {
      updateRecommendationPrefs({ selectedPlaylistIds: cur.filter((x) => x !== id) })
    } else {
      updateRecommendationPrefs({ selectedPlaylistIds: [...cur, id] })
    }
  }

  const handleGenerate = async () => {
    if (loading) return
    setErrorMsg('')
    setLoading(true)
    try {
      if (mode === 'lx') {
        const res = await generateLxRecommendations({
          sources: storeState.prefs.sources,
          variety: storeState.prefs.variety,
          avoidRecent: storeState.prefs.avoidRecent,
          selectedPlaylistIds: storeState.prefs.selectedPlaylistIds,
          customHint: storeState.prefs.customHint,
        })
        saveRecommendationBatch('lx', res)
        if (!res.items.length) {
          toast('未找到新的可推荐曲目，可尝试放宽音源或恢复屏蔽')
        } else {
          toast(`已为你精选 ${res.items.length} 首歌曲`)
        }
      } else {
        if (!storeState.aiConfig.apiKey.trim()) {
          setDraftBaseUrl(storeState.aiConfig.baseUrl)
          setDraftModel(storeState.aiConfig.model)
          setDraftApiKey(storeState.aiConfig.apiKey)
          setShowAiConfigModal(true)
          setLoading(false)
          return
        }
        const res = await generateAiRecommendations({
          config: storeState.aiConfig,
          prompt: storeState.aiConfig.prompt,
          sources: storeState.prefs.sources,
          variety: storeState.prefs.variety,
          avoidRecent: storeState.prefs.avoidRecent,
          selectedPlaylistIds: storeState.prefs.selectedPlaylistIds,
        })
        saveRecommendationBatch('ai', res)
        setAiPanelExpanded(false)
        toast(`AI 已为你策展 ${res.items.length} 首歌曲`)
      }
    } catch (err: any) {
      const msg = err?.message || '生成推荐失败，请检查网络或配置'
      setErrorMsg(msg)
      toast(msg)
    } finally {
      setLoading(false)
    }
  }

  const handlePlayAt = (index: number) => {
    if (!items.length) return
    const musics = items.map((i) => i.musicInfo)
    void playOnlineList(listKey, musics, index)
  }

  const handleQueueAll = () => {
    if (!items.length) return
    addTempPlayList(items.map((item) => ({ listId: listKey, musicInfo: item.musicInfo, isTop: false })))
    toast(`已将 ${items.length} 首歌曲加入待播队列`)
  }

  const handleQueueSingle = (item: RankedRecommendation) => {
    addTempPlayList([{ listId: listKey, musicInfo: item.musicInfo, isTop: true }])
    toast(`《${item.musicInfo.name}》已插队到下一首播放`)
  }

  const handleSaveAllToLove = () => {
    if (!items.length) return
    const musics = items.map((i) => i.musicInfo)
    void addListMusics(LIST_IDS.LOVE, musics, settingState.setting['list.addMusicLocationType']).then(() => {
      toast(`已收藏 ${musics.length} 首到「我喜欢」`)
    })
  }

  const handleDismiss = (item: RankedRecommendation) => {
    const res = dismissRecommendation(mode, item.id)
    if (!res) return
    syncTempQueueIfPlayingThis(res.items)
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    setUndoInfo({ mode, result: res })
    undoTimerRef.current = setTimeout(() => {
      setUndoInfo(null)
    }, 6000)
  }

  const handleUndoDismiss = () => {
    if (!undoInfo) return
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current)
    undoDismissRecommendation(undoInfo.mode, undoInfo.result)
    const refreshed = getRecommendationState()[undoInfo.mode]
    if (refreshed) syncTempQueueIfPlayingThis(refreshed.items)
    setUndoInfo(null)
    toast('已撤销屏蔽')
  }

  const handleResetBlocked = () => {
    void clearBlockedRecommendations().then(() => {
      toast('已清空屏蔽记录，下次刷新生效')
    })
  }

  const handleOpenAiConfig = () => {
    setDraftBaseUrl(storeState.aiConfig.baseUrl)
    setDraftModel(storeState.aiConfig.model)
    setDraftApiKey(storeState.aiConfig.apiKey)
    setShowAiConfigModal(true)
  }

  const handleSaveAiConfig = () => {
    updateAiConfig({
      baseUrl: draftBaseUrl.trim() || 'https://api.openai.com/v1',
      model: draftModel.trim() || 'gpt-4o-mini',
      apiKey: draftApiKey.trim(),
    })
    setShowAiConfigModal(false)
    toast('AI 模型配置已保存')
  }

  const handleTestAi = async () => {
    if (testingAi) return
    setTestingAi(true)
    try {
      const reply = await testAiConnection({
        baseUrl: draftBaseUrl,
        model: draftModel,
        apiKey: draftApiKey,
        prompt: '',
      })
      toast(`连接成功：${reply}`)
    } catch (err: any) {
      toast(err?.message || '连接失败', 'long')
    } finally {
      setTestingAi(false)
    }
  }

  const renderHeader = () => (
    <View style={styles.headerBlock}>
      {/* 模式切换 */}
      <View style={[styles.segmentBar, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        {([
          ['lx', 'LX 智能推荐'],
          ['ai', 'AI 策展推荐'],
        ] as const).map(([id, label]) => {
          const active = mode === id
          return (
            <TouchableOpacity
              key={id}
              onPress={() => {
                setMode(id)
                setErrorMsg('')
              }}
              style={[styles.segmentBtn, active && { backgroundColor: c.accent }]}
            >
              <Text size={13} color={active ? c.onAccent : c.muted} style={{ fontWeight: active ? '700' : '600' }}>
                {label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>

      {/* 配置卡片 */}
      <View style={[styles.controlCard, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        {/* 音源 + 探索度 */}
        <View style={styles.chipRow}>
          <Text size={11} color={c.muted} style={styles.chipLabel}>
            音源
          </Text>
          {SOURCE_OPTIONS.map((opt) => {
            const active = storeState.prefs.sources.includes(opt.id)
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => handleToggleSource(opt.id)}
                style={[
                  styles.chip,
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

        <View style={styles.chipRow}>
          <Text size={11} color={c.muted} style={styles.chipLabel}>
            风格
          </Text>
          {VARIETY_OPTIONS.map((opt) => {
            const active = storeState.prefs.variety === opt.id
            return (
              <TouchableOpacity
                key={opt.id}
                onPress={() => updateRecommendationPrefs({ variety: opt.id })}
                style={[
                  styles.chip,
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

        {/* 参考歌单 & 避开近期 */}
        <View style={styles.optionRow}>
          <TouchableOpacity
            onPress={() => setShowPlaylistPicker(true)}
            style={[styles.miniOptionBtn, { backgroundColor: c.card, borderColor: c.line }]}
          >
            <Icon name="album" size={13} color={c.accent} />
            <Text size={11} color={c.text}>
              {storeState.prefs.selectedPlaylistIds.length
                ? `参考 ${storeState.prefs.selectedPlaylistIds.length} 个歌单`
                : '参考全部歌单'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => updateRecommendationPrefs({ avoidRecent: !storeState.prefs.avoidRecent })}
            style={[
              styles.miniOptionBtn,
              {
                backgroundColor: storeState.prefs.avoidRecent ? c.accentSoft : c.card,
                borderColor: storeState.prefs.avoidRecent ? c.accent : c.line,
              },
            ]}
          >
            <SvgIcon name="check" size={12} color={storeState.prefs.avoidRecent ? c.accent : c.muted} />
            <Text size={11} color={storeState.prefs.avoidRecent ? c.accent : c.muted}>
              避开近期听过
            </Text>
          </TouchableOpacity>

          {mode === 'ai' ? (
            <TouchableOpacity
              onPress={handleOpenAiConfig}
              style={[styles.miniOptionBtn, { backgroundColor: c.card, borderColor: c.line }]}
            >
              <Icon name="slider" size={13} color={c.accent} />
              <Text size={11} color={c.text}>
                {storeState.aiConfig.apiKey ? storeState.aiConfig.model : '配置模型'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* 引导关键词或 AI 偏好面板 */}
        {mode === 'lx' ? (
          <TextInput
            value={storeState.prefs.customHint}
            onChangeText={(txt) => updateRecommendationPrefs({ customHint: txt })}
            placeholder="可选：输入想听的氛围或风格（如 深夜 R&B / 日系治愈）"
            placeholderTextColor={c.muted}
            style={[styles.promptInput, { color: c.text, backgroundColor: c.card, borderColor: c.line }]}
          />
        ) : (
          <View>
            {items.length > 0 && !aiPanelExpanded ? (
              <TouchableOpacity
                onPress={() => setAiPanelExpanded(true)}
                style={[styles.collapseToggle, { backgroundColor: c.card, borderColor: c.line }]}
              >
                <Text size={12} color={c.muted} numberOfLines={1} style={{ flex: 1 }}>
                  偏好：{storeState.aiConfig.prompt || '按我的听歌习惯智能推荐'}
                </Text>
                <Text size={11} color={c.accent} style={{ fontWeight: '600' }}>
                  修改偏好
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={{ gap: 6 }}>
                <TextInput
                  multiline
                  numberOfLines={2}
                  value={storeState.aiConfig.prompt}
                  onChangeText={(txt) => updateAiConfig({ prompt: txt })}
                  placeholder="描述你现在的心情、场景或想探索的曲风（如：雨夜写代码时适合的轻爵士与氛围电子）"
                  placeholderTextColor={c.muted}
                  style={[styles.aiTextarea, { color: c.text, backgroundColor: c.card, borderColor: c.line }]}
                />
                {items.length > 0 ? (
                  <TouchableOpacity onPress={() => setAiPanelExpanded(false)} style={{ alignSelf: 'flex-end' }}>
                    <Text size={11} color={c.muted}>
                      收起输入框
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
          </View>
        )}

        <TouchableOpacity
          disabled={loading}
          onPress={() => {
            void handleGenerate()
          }}
          style={[styles.generateBtn, { backgroundColor: c.accent, opacity: loading ? 0.72 : 1 }]}
        >
          {loading ? (
            <ActivityIndicator size="small" color={c.onAccent} />
          ) : (
            <SvgIcon name="sparkles" size={16} color={c.onAccent} />
          )}
          <Text size={14} color={c.onAccent} style={{ fontWeight: '700' }}>
            {loading
              ? mode === 'ai'
                ? 'AI 正在挑选并匹配曲库…'
                : '正在分析口味并生成…'
              : items.length
                ? '换一批推荐'
                : mode === 'ai'
                  ? '生成 AI 推荐歌单'
                  : '立即生成为你推荐'}
          </Text>
        </TouchableOpacity>

        {errorMsg ? (
          <Text size={12} color="#E11D48" style={{ marginTop: 4 }}>
            {errorMsg}
          </Text>
        ) : null}
      </View>

      {/* 结果摘要与批量操作栏 */}
      {items.length > 0 ? (
        <View style={styles.resultHeader}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text size={13} color={c.text} style={{ fontWeight: '700' }}>
              为你挑出 {items.length} 首 · {formatUpdated(batch?.updatedAt)}
            </Text>
            {batch?.profileSummary ? (
              <Text size={11} color={c.muted} numberOfLines={2}>
                {batch.profileSummary}
              </Text>
            ) : null}
          </View>
          <View style={styles.bulkActions}>
            <TouchableOpacity
              onPress={() => handlePlayAt(0)}
              style={[styles.bulkBtn, { backgroundColor: c.accent }]}
            >
              <Icon name="play" size={12} color={c.onAccent} />
              <Text size={11} color={c.onAccent} style={{ fontWeight: '700' }}>
                播放全部
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleQueueAll}
              style={[styles.bulkBtn, { backgroundColor: c.glass, borderColor: c.glassLine, borderWidth: 0.5 }]}
            >
              <Text size={11} color={c.text} style={{ fontWeight: '600' }}>
                全部待播
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleSaveAllToLove}
              style={[styles.bulkBtn, { backgroundColor: c.glass, borderColor: c.glassLine, borderWidth: 0.5 }]}
            >
              <Text size={11} color={c.text} style={{ fontWeight: '600' }}>
                全部喜欢
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  )

  const renderItem = ({ item, index }: { item: RankedRecommendation; index: number }) => {
    const info = item.musicInfo
    const isPlaying = playingMusic.id === info.id
    const srcLabel = SOURCE_TAG[info.source] || info.source.toUpperCase()
    return (
      <View
        style={[
          styles.trackRow,
          {
            backgroundColor: isPlaying ? c.accentSoft : 'transparent',
            borderBottomColor: c.line,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => handlePlayAt(index)}
          style={styles.trackMain}
        >
          <View style={styles.coverWrap}>
            <Image url={info.meta.picUrl} style={styles.cover} />
            {isPlaying ? (
              <View style={styles.coverPlayingMask}>
                <PlayingIcon color="#FFFFFF" />
              </View>
            ) : null}
          </View>
          <View style={styles.trackText}>
            <Text size={14} numberOfLines={1} color={isPlaying ? c.accent : c.text} style={{ fontWeight: '700' }}>
              {info.name}
            </Text>
            <View style={styles.trackSubRow}>
              <View style={[styles.srcBadge, { backgroundColor: c.glass }]}>
                <Text size={9} color={c.accent} style={{ fontWeight: '700' }}>
                  {srcLabel}
                </Text>
              </View>
              <Text size={11} numberOfLines={1} color={c.muted} style={{ flex: 1 }}>
                {info.singer || '未知歌手'}
                {info.interval ? ` · ${info.interval}` : ''}
              </Text>
            </View>
            <Text size={11} numberOfLines={1} color={c.muted} style={{ marginTop: 2 }}>
              {item.reason}
            </Text>
          </View>
        </TouchableOpacity>

        <View style={styles.trackActions}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`插队播放 ${info.name}`}
            onPress={() => handleQueueSingle(item)}
            style={styles.iconAction}
          >
            <SvgIcon name="queue" size={16} color={c.muted} />
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`收藏 ${info.name}`}
            onPress={() => addModalRef.current?.show({ musicInfo: info, listId: listKey, isMove: false })}
            style={styles.iconAction}
          >
            <Icon name="add-music" size={17} color={c.muted} />
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`不感兴趣 ${info.name}`}
            onPress={() => handleDismiss(item)}
            style={styles.iconAction}
          >
            <Icon name="close" size={13} color={c.muted} />
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={renderHeader}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          loading ? null : (
            <View style={styles.emptyBox}>
              <SvgIcon name="sparkles" size={40} color={c.muted} />
              <Text size={15} color={c.text} style={{ fontWeight: '700', marginTop: 10 }}>
                {mode === 'ai' ? '让 AI 为你定制专属歌单' : '发现还没收进歌单的好歌'}
              </Text>
              <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 19 }}>
                {mode === 'ai'
                  ? '输入任意心情或场景描述，AI 将结合你的曲库与真实曲源生成可播放推荐。'
                  : '综合你的歌单、喜欢与听歌时长画像，跨平台挑出不重复的新发现。'}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          blockedCount > 0 ? (
            <TouchableOpacity onPress={handleResetBlocked} style={styles.footerReset}>
              <SvgIcon name="undo" size={14} color={c.muted} />
              <Text size={12} color={c.muted}>
                恢复不感兴趣歌曲（{blockedCount} 首）
              </Text>
            </TouchableOpacity>
          ) : null
        }
      />

      {/* 撤销悬浮条 */}
      {undoInfo ? (
        <View style={[styles.undoBar, { backgroundColor: c.dark ? '#1F222A' : '#181A20', borderColor: c.glassLine }]}>
          <Text size={12} color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>
            已屏蔽《{undoInfo.result.removed.musicInfo.name}》
            {undoInfo.result.replacement ? '，已补位新歌' : ''}
          </Text>
          <TouchableOpacity onPress={handleUndoDismiss} style={styles.undoBtn}>
            <SvgIcon name="undo" size={14} color={c.accent} />
            <Text size={12} color={c.accent} style={{ fontWeight: '700' }}>
              撤销
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* 参考歌单选择弹窗 */}
      <RNModal visible={showPlaylistPicker} transparent animationType="fade" onRequestClose={() => setShowPlaylistPicker(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: c.bg, borderColor: c.glassLine }]}>
            <Text size={16} color={c.text} style={{ fontWeight: '700', marginBottom: 4 }}>
              选择参考歌单
            </Text>
            <Text size={12} color={c.muted} style={{ marginBottom: 12 }}>
              不勾选任何歌单时默认综合全部歌单与听歌记录
            </Text>
            <ScrollView style={{ maxHeight: 280 }}>
              {allSelectableLists.map((pl) => {
                const selected = storeState.prefs.selectedPlaylistIds.includes(pl.id)
                return (
                  <TouchableOpacity
                    key={pl.id}
                    onPress={() => handleTogglePlaylist(pl.id)}
                    style={[styles.pickerRow, { borderBottomColor: c.line }]}
                  >
                    <Text size={14} color={c.text} style={{ flex: 1 }}>
                      {pl.name}
                    </Text>
                    <View
                      style={[
                        styles.checkBox,
                        {
                          backgroundColor: selected ? c.accent : 'transparent',
                          borderColor: selected ? c.accent : c.muted,
                        },
                      ]}
                    >
                      {selected ? <SvgIcon name="check" size={12} color={c.onAccent} /> : null}
                    </View>
                  </TouchableOpacity>
                )
              })}
            </ScrollView>
            <View style={styles.modalFooter}>
              <TouchableOpacity
                onPress={() => updateRecommendationPrefs({ selectedPlaylistIds: [] })}
                style={[styles.modalBtn, { backgroundColor: c.glass }]}
              >
                <Text size={13} color={c.muted}>
                  重置为全部
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setShowPlaylistPicker(false)}
                style={[styles.modalBtn, { backgroundColor: c.accent }]}
              >
                <Text size={13} color={c.onAccent} style={{ fontWeight: '700' }}>
                  完成
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </RNModal>

      {/* AI 配置弹窗 */}
      <RNModal visible={showAiConfigModal} transparent animationType="fade" onRequestClose={() => setShowAiConfigModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: c.bg, borderColor: c.glassLine }]}>
            <Text size={16} color={c.text} style={{ fontWeight: '700', marginBottom: 4 }}>
              AI 推荐模型配置
            </Text>
            <Text size={12} color={c.muted} style={{ marginBottom: 12 }}>
              支持所有 OpenAI Chat Completions 兼容接口，配置仅保存在本机
            </Text>

            <Text size={12} color={c.muted} style={styles.fieldLabel}>
              接口地址 (Base URL)
            </Text>
            <TextInput
              value={draftBaseUrl}
              onChangeText={setDraftBaseUrl}
              autoCapitalize="none"
              placeholder="https://api.openai.com/v1"
              placeholderTextColor={c.muted}
              style={[styles.modalInput, { color: c.text, backgroundColor: c.glass, borderColor: c.glassLine }]}
            />

            <Text size={12} color={c.muted} style={styles.fieldLabel}>
              模型名称 (Model)
            </Text>
            <TextInput
              value={draftModel}
              onChangeText={setDraftModel}
              autoCapitalize="none"
              placeholder="gpt-4o-mini / deepseek-chat"
              placeholderTextColor={c.muted}
              style={[styles.modalInput, { color: c.text, backgroundColor: c.glass, borderColor: c.glassLine }]}
            />

            <Text size={12} color={c.muted} style={styles.fieldLabel}>
              API Key
            </Text>
            <TextInput
              value={draftApiKey}
              onChangeText={setDraftApiKey}
              autoCapitalize="none"
              secureTextEntry
              placeholder="sk-..."
              placeholderTextColor={c.muted}
              style={[styles.modalInput, { color: c.text, backgroundColor: c.glass, borderColor: c.glassLine }]}
            />

            <View style={styles.modalFooter}>
              <TouchableOpacity
                disabled={testingAi}
                onPress={() => {
                  void handleTestAi()
                }}
                style={[styles.modalBtn, { backgroundColor: c.glass }]}
              >
                <Text size={12} color={c.accent} style={{ fontWeight: '600' }}>
                  {testingAi ? '测试中…' : '测试连接'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setShowAiConfigModal(false)}
                style={[styles.modalBtn, { backgroundColor: c.glass }]}
              >
                <Text size={12} color={c.muted}>
                  取消
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveAiConfig}
                style={[styles.modalBtn, { backgroundColor: c.accent }]}
              >
                <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
                  保存
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </RNModal>

      <MusicAddModal ref={addModalRef} />
    </View>
  )
})

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 60,
  },
  headerBlock: {
    paddingHorizontal: 18,
    paddingTop: 8,
    gap: 12,
  },
  segmentBar: {
    flexDirection: 'row',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  chipLabel: {
    width: 30,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  miniOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  promptInput: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 12,
  },
  aiTextarea: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 12,
    minHeight: 62,
    textAlignVertical: 'top',
  },
  collapseToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  generateBtn: {
    height: 44,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  resultHeader: {
    gap: 10,
    paddingTop: 4,
    paddingBottom: 6,
  },
  bulkActions: {
    flexDirection: 'row',
    gap: 8,
  },
  bulkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  trackMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  coverWrap: {
    width: 50,
    height: 50,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  cover: {
    width: 50,
    height: 50,
    borderRadius: 10,
  },
  coverPlayingMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,12,16,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackText: {
    flex: 1,
    minWidth: 0,
  },
  trackSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  srcBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
  },
  trackActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 4,
  },
  iconAction: {
    width: 40,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    paddingHorizontal: 32,
    paddingVertical: 48,
    alignItems: 'center',
    gap: 6,
  },
  footerReset: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 20,
  },
  undoBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    elevation: 6,
  },
  undoBtn: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  checkBox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldLabel: {
    marginTop: 8,
    marginBottom: 4,
  },
  modalInput: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 16,
  },
  modalBtn: {
    minHeight: 40,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
    justifyContent: 'center',
  },
})
