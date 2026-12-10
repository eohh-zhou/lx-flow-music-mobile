import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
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
import biliSdk from '@/utils/musicSdk/bili'
import { isBilibiliListInput } from '@/utils/musicSdk/bili/utils'
import { toNewMusicInfo } from '@/utils'
import { addListMusics, createUserList, playOnlineList } from '@/core/list'
import { addTempPlayList } from '@/core/player/tempPlayList'
import settingState from '@/store/setting/state'
import { toast } from '@/utils/tools'

const ERROR_MESSAGES: Record<string, string> = {
  bilibili__error_input: '链接格式不支持，请粘贴 BV/av 号、收藏夹、合集或 b23.tv 链接',
  bilibili__error_private: '该收藏夹为私密状态或无访问权限',
  bilibili__error_missing: '视频或合集不存在',
  bilibili__error_rate_limit: '触发 B 站请求频控，请稍后再试',
  bilibili__error_request: 'B 站接口请求失败，请稍后重试',
}

export default memo(() => {
  const c = useFlowColors()
  const playingMusic = usePlayerMusicInfo()
  const addModalRef = useRef<MusicAddModalType>(null)

  const [inputText, setInputText] = useState('')
  const [loading, setLoading] = useState(false)
  const [sectionTitle, setSectionTitle] = useState('B 站音乐区热门')
  const [sectionSubtitle, setSectionSubtitle] = useState('无需登录，原生 DASH 音频直连播放')
  const [tracks, setTracks] = useState<LX.Music.MusicInfoOnline[]>([])
  const [importing, setImporting] = useState(false)

  const loadHotMusic = useCallback(async () => {
    setLoading(true)
    try {
      const raw = await biliSdk.songList.getHotMusicList(24)
      const list = raw.map((item: any) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
      setTracks(list)
      setSectionTitle('B 站音乐区热门')
      setSectionSubtitle(`已加载 ${list.length} 首热门音乐视频，点击即播`)
    } catch (err: any) {
      toast(ERROR_MESSAGES[err?.message] || err?.message || '加载 B 站热门失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadHotMusic()
  }, [loadHotMusic])

  const handleSubmit = async () => {
    const query = inputText.trim()
    if (!query) {
      void loadHotMusic()
      return
    }
    setLoading(true)
    try {
      if (isBilibiliListInput(query)) {
        const res = await biliSdk.songList.getListDetail(query, 1)
        const list = (res.list || []).map((item: any) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
        setTracks(list)
        setSectionTitle(res.info?.name || 'B 站解析歌单')
        setSectionSubtitle(`共解析 ${list.length} 首${res.info?.author ? ` · UP主 ${res.info.author}` : ''}`)
        if (!list.length) toast('未在该链接中解析到可用音频')
      } else {
        const res = await biliSdk.musicSearch.search(query, 1, 24)
        const list = (res.list || []).map((item: any) => toNewMusicInfo(item) as LX.Music.MusicInfoOnline)
        setTracks(list)
        setSectionTitle(`B 站搜索：${query}`)
        setSectionSubtitle(`找到 ${list.length} 首音乐区结果`)
      }
    } catch (err: any) {
      toast(ERROR_MESSAGES[err?.message] || err?.message || '解析或搜索失败', 'long')
    } finally {
      setLoading(false)
    }
  }

  const handlePlayAt = (index: number) => {
    if (!tracks.length) return
    void playOnlineList('bili_zone', tracks, index)
  }

  const handleImportAsPlaylist = async () => {
    if (!tracks.length || importing) return
    setImporting(true)
    try {
      const id = `bili_list_${Date.now()}`
      const name = sectionTitle.replace(/^B 站搜索：/, 'B站 · ').slice(0, 32)
      await createUserList(0, [{ id, name, source: 'bili', locationUpdateTime: Date.now() }])
      await addListMusics(id, tracks, settingState.setting['list.addMusicLocationType'])
      toast(`已导入为歌单「${name}」（${tracks.length} 首）`, 'long')
    } catch (err: any) {
      toast(`导入失败：${err?.message || '未知错误'}`)
    } finally {
      setImporting(false)
    }
  }

  const renderHeader = () => (
    <View style={styles.header}>
      <View style={[styles.searchBox, { backgroundColor: c.glass, borderColor: c.glassLine }]}>
        <SvgIcon name="bilibili" size={18} color={c.accent} />
        <TextInput
          value={inputText}
          onChangeText={setInputText}
          onSubmitEditing={() => {
            void handleSubmit()
          }}
          returnKeyType="search"
          placeholder="搜 B 站音乐，或粘贴 BV 号 / 收藏夹 / 合集链接"
          placeholderTextColor={c.muted}
          style={[styles.input, { color: c.text }]}
        />
        {inputText ? (
          <TouchableOpacity onPress={() => setInputText('')} style={styles.clearBtn}>
            <Icon name="close" size={12} color={c.muted} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          onPress={() => {
            void handleSubmit()
          }}
          style={[styles.goBtn, { backgroundColor: c.accent }]}
        >
          <Text size={12} color={c.onAccent} style={{ fontWeight: '700' }}>
            解析
          </Text>
        </TouchableOpacity>
      </View>

      <View style={styles.sectionBar}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text size={16} color={c.text} numberOfLines={1} style={{ fontWeight: '700' }}>
            {sectionTitle}
          </Text>
          <Text size={11} color={c.muted} numberOfLines={1} style={{ marginTop: 2 }}>
            {sectionSubtitle}
          </Text>
        </View>
        {tracks.length > 0 ? (
          <View style={styles.sectionActions}>
            <TouchableOpacity
              onPress={() => handlePlayAt(0)}
              style={[styles.pillBtn, { backgroundColor: c.accent }]}
            >
              <Icon name="play" size={11} color={c.onAccent} />
              <Text size={11} color={c.onAccent} style={{ fontWeight: '700' }}>
                全部播放
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              disabled={importing}
              onPress={() => {
                void handleImportAsPlaylist()
              }}
              style={[styles.pillBtn, { backgroundColor: c.glass, borderColor: c.glassLine, borderWidth: 0.5 }]}
            >
              <Text size={11} color={c.text} style={{ fontWeight: '600' }}>
                {importing ? '导入中…' : '导入歌单'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    </View>
  )

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={tracks}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={renderHeader}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 48 }}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            {loading ? (
              <ActivityIndicator color={c.accent} />
            ) : (
              <>
                <SvgIcon name="bilibili" size={40} color={c.muted} />
                <Text size={14} color={c.text} style={{ fontWeight: '700', marginTop: 10 }}>
                  搜索或粘贴任意 B 站音乐链接
                </Text>
                <Text size={12} color={c.muted} style={{ textAlign: 'center', lineHeight: 18 }}>
                  支持单曲 BV/av 号、多 P 分集视频、公开收藏夹、UP 主合集与系列列表
                </Text>
              </>
            )}
          </View>
        }
        renderItem={({ item, index }) => {
          const isPlaying = playingMusic.id === item.id
          return (
            <View
              style={[
                styles.row,
                {
                  backgroundColor: isPlaying ? c.accentSoft : 'transparent',
                  borderBottomColor: c.line,
                },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => handlePlayAt(index)}
                style={styles.rowMain}
              >
                <View style={styles.coverWrap}>
                  <Image url={item.meta.picUrl} style={styles.cover} />
                  {isPlaying ? (
                    <View style={styles.coverMask}>
                      <PlayingIcon color="#FFFFFF" />
                    </View>
                  ) : null}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Text size={14} numberOfLines={1} color={isPlaying ? c.accent : c.text} style={{ fontWeight: '700' }}>
                    {item.name}
                  </Text>
                  <Text size={11} numberOfLines={1} color={c.muted}>
                    {item.singer}
                    {item.interval ? ` · ${item.interval}` : ''}
                  </Text>
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  addTempPlayList([{ listId: 'bili_zone', musicInfo: item, isTop: true }])
                  toast(`《${item.name}》已加入下一首播放`)
                }}
                style={styles.iconBtn}
              >
                <SvgIcon name="queue" size={16} color={c.muted} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => addModalRef.current?.show({ musicInfo: item, listId: 'bili_zone', isMove: false })}
                style={styles.iconBtn}
              >
                <Icon name="add-music" size={17} color={c.muted} />
              </TouchableOpacity>
            </View>
          )
        }}
      />
      <MusicAddModal ref={addModalRef} />
    </View>
  )
})

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 12,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: 12,
    paddingRight: 6,
    height: 46,
  },
  input: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 6,
  },
  clearBtn: {
    padding: 6,
  },
  goBtn: {
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sectionActions: {
    flexDirection: 'row',
    gap: 6,
  },
  pillBtn: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  coverWrap: {
    width: 56,
    height: 44,
    borderRadius: 9,
    overflow: 'hidden',
    position: 'relative',
  },
  cover: {
    width: 56,
    height: 44,
    borderRadius: 9,
  },
  coverMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(10,12,16,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtn: {
    width: 40,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    paddingHorizontal: 32,
    paddingVertical: 56,
    alignItems: 'center',
    gap: 6,
  },
})
