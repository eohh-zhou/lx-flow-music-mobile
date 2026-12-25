import { saveLyric, saveMusicUrl, getMusicUrl as getStoreMusicUrl } from '@/utils/data'
import { updateListMusics } from '@/core/list'
import settingState from '@/store/setting/state'

import wySdk from '@/utils/musicSdk/wy'
import biliSdk from '@/utils/musicSdk/bili'
import { toOldMusicInfo } from '@/utils'
import {
  buildLyricInfo,
  getPlayQuality,
  handleGetOnlineLyricInfo,
  handleGetOnlineMusicUrl,
  handleGetOnlinePicUrl,
  getCachedLyricInfo, QUALITY_RANK,
} from './utils'
import { isSuspiciousCrossPlatformAudioUrl } from './sourceGuard'
import { findReusableCachedAudioUrl, recordAudioCacheUrl } from './audioCacheIndex'
import {toast} from "@/utils/tools.ts"
import {fetchAndApplyDetailedQuality} from "@/utils/musicSdk/wy/musicDetail.js"
import userState from '@/store/user/state'

/* export const setMusicUrl = ({ musicInfo, type, url }: {
  musicInfo: LX.Music.MusicInfo
  type: LX.Quality
  url: string
}) => {
  saveMusicUrl(musicInfo, type, url)
}

export const setPic = (datas: {
  listId: string
  musicInfo: LX.Music.MusicInfo
  url: string
}) => {
  datas.musicInfo.img = datas.url
  updateMusicInfo({
    listId: datas.listId,
    id: datas.musicInfo.songmid,
    data: { img: datas.url },
    musicInfo: datas.musicInfo,
  })
}
 */

export const getMusicUrl = async ({
  musicInfo,
  quality,
  isRefresh,
  allowToggleSource = true,
  onToggleSource = () => {},
}: {
  musicInfo: LX.Music.MusicInfoOnline
  quality?: LX.Quality
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  // if (!musicInfo._types[type]) {
  //   // 兼容旧版酷我源搜索列表过滤128k音质的bug
  //   if (!(musicInfo.source == 'kw' && type == '128k')) throw new Error('该歌曲没有可播放的音频')

  //   // return Promise.reject(new Error('该歌曲没有可播放的音频'))
  // }

  let currentMusicInfo = musicInfo;
  const preferredQuality = settingState.setting['player.playQuality'];

  // B 站音频流自带原生 DASH 解析；已完整缓存在本地磁盘时优先命中离线缓存，下架或断网时无缝回放
  if (currentMusicInfo.source === 'bili') {
    const biliQuality: LX.Quality = quality ?? '320k'
    if (!isRefresh) {
      const cachedBili = await findReusableCachedAudioUrl(currentMusicInfo, biliQuality, {
        mode: 'prefer',
      })
      if (cachedBili) return cachedBili.url
    }
    try {
      const { url } = await biliSdk.getMusicUrl(toOldMusicInfo(currentMusicInfo)).promise
      if (!url) throw new Error('获取 B 站音频地址失败')
      void recordAudioCacheUrl(currentMusicInfo.id, url, biliQuality, biliQuality)
      return url
    } catch (biliErr) {
      const offlineBili = await findReusableCachedAudioUrl(currentMusicInfo, biliQuality, {
        mode: 'offline_fallback',
      })
      if (offlineBili) return offlineBili.url
      throw biliErr
    }
  }

  // 检查是否需要获取详细音质
  const isWySource = currentMusicInfo.source === 'wy';
  const hasFullDetails = currentMusicInfo.meta._full;
  console.log("播放：currentMusicInfo:", currentMusicInfo);

  if (isWySource && !hasFullDetails) {
    const availableQualities = Object.keys(currentMusicInfo.meta._qualitys);
    const preferredQualityIndex = QUALITY_RANK.indexOf(preferredQuality);
    const maxAvailableQualityIndex = Math.min(...availableQualities.map(q => QUALITY_RANK.indexOf(q as LX.Quality)));

    // 特殊情况：用户想要的音质比当前已知的最好音质还要高，此时需要等待获取（失败时不阻断播放或离线缓存）
    if (preferredQualityIndex < maxAvailableQualityIndex) {
      console.log('用户想要的音质比当前已知的最好音质还要高，获取音质详情');
      currentMusicInfo = await fetchAndApplyDetailedQuality(currentMusicInfo).catch(
        () => currentMusicInfo
      );
    } else {
      console.log('用户想要的音质比当前已知的最好音质还要低，无需获取音质详情');
      void fetchAndApplyDetailedQuality(currentMusicInfo).catch(() => {});
    }
  }

  const targetQuality = quality ?? getPlayQuality(preferredQuality, currentMusicInfo);

  const cachedUrl = await getStoreMusicUrl(currentMusicInfo, targetQuality)
  if (cachedUrl && !isRefresh && !isSuspiciousCrossPlatformAudioUrl(currentMusicInfo.source, cachedUrl)) {
    void recordAudioCacheUrl(currentMusicInfo.id, cachedUrl, targetQuality, targetQuality)
    return cachedUrl
  }

  // 若请求的偏好音质未直接命中，检查磁盘中是否已有该偏好音质上次降级播放落盘的音频缓存（免重复换签名破坏缓存）
  if (!isRefresh) {
    const reusable = await findReusableCachedAudioUrl(currentMusicInfo, targetQuality, {
      mode: 'prefer',
    })
    if (reusable) return reusable.url
  }

  const recordFetchedUrl = (url: string, actualQuality: LX.Quality) => {
    void recordAudioCacheUrl(currentMusicInfo.id, url, actualQuality, targetQuality)
    if (currentMusicInfo.id !== musicInfo.id) {
      void recordAudioCacheUrl(musicInfo.id, url, actualQuality, targetQuality)
    }
  }

  const fallbackToOfflineCacheOrThrow = async (err: unknown): Promise<string> => {
    const offlineHit = await findReusableCachedAudioUrl(currentMusicInfo, targetQuality, {
      mode: 'offline_fallback',
      excludeUrl: isRefresh ? cachedUrl || undefined : undefined,
    })
    if (offlineHit) {
      console.log('Online url fetch failed, playing verified on-disk cached audio:', offlineHit.quality)
      return offlineHit.url
    }
    if (currentMusicInfo.id !== musicInfo.id) {
      const origOfflineHit = await findReusableCachedAudioUrl(musicInfo, targetQuality, {
        mode: 'offline_fallback',
      })
      if (origOfflineHit) return origOfflineHit.url
    }
    throw err
  }

  // 定义高音质列表
  const highQualityLevels: LX.Quality[] = ['flac24bit', 'flac', 'hires', 'master', 'atmos', 'atmos_plus'];

  const isVipUser = userState.wy_vip_type !== 0;
  const isVipSong = currentMusicInfo.meta.fee === 1;
  const isHighQuality = highQualityLevels.includes(targetQuality);

  // 非网易源或不是网易云vip且歌曲是vip歌曲或高音质歌曲
  const preferApi = !isWySource || (!isVipUser && (isVipSong || isHighQuality))

  console.log("vip:" + userState.wy_vip_type)
  if (preferApi) {
    try {
      console.log('Attempting to get music URL via custom API');
      // 优先尝试自定义音源 (API)
      const result = await handleGetOnlineMusicUrl({
        musicInfo: currentMusicInfo,
        quality: targetQuality,
        onToggleSource,
        isRefresh,
        allowToggleSource,
      });
      console.log('Custom API request succeeded', result);
      if (result.musicInfo.id != currentMusicInfo.id && !result.isFromCache)
        void saveMusicUrl(result.musicInfo, result.quality, result.url);
      if (!isSuspiciousCrossPlatformAudioUrl(currentMusicInfo.source, result.url)) {
        void saveMusicUrl(currentMusicInfo, result.quality, result.url);
        recordFetchedUrl(result.url, result.quality)
      }
      return result.url;
    } catch (apiError) {
      console.log('Custom API request failed', apiError);
      return fallbackToOfflineCacheOrThrow(apiError);
    }
  }

  // 默认流程
  if (musicInfo.source == 'wy' && settingState.setting['common.wy_cookie']) {
    try {
      const { url } = await wySdk.cookie.getMusicUrl(currentMusicInfo, targetQuality).promise;
      if (url) {
        void saveMusicUrl(currentMusicInfo, targetQuality, url);
        if (currentMusicInfo.id !== musicInfo.id) void saveMusicUrl(musicInfo, targetQuality, url);
        recordFetchedUrl(url, targetQuality)
        return url;
      }
    } catch (error) {
      console.log('Get music url with cookie failed, fallback to custom api', error);
    }
  }

  try {
    const { url, quality: actualQuality, musicInfo: targetMusicInfo, isFromCache } =
      await handleGetOnlineMusicUrl({
        musicInfo: currentMusicInfo,
        quality: targetQuality,
        onToggleSource,
        isRefresh,
        allowToggleSource,
      })
    if (targetMusicInfo.id != currentMusicInfo.id && !isFromCache)
      void saveMusicUrl(targetMusicInfo, actualQuality, url)
    void saveMusicUrl(currentMusicInfo, actualQuality, url)
    if (currentMusicInfo.id !== musicInfo.id) void saveMusicUrl(musicInfo, actualQuality, url)
    recordFetchedUrl(url, actualQuality)
    return url
  } catch (err) {
    return fallbackToOfflineCacheOrThrow(err)
  }
}

export const getPicUrl = async ({
  musicInfo,
  listId,
  isRefresh,
  allowToggleSource = true,
  onToggleSource = () => {},
}: {
  musicInfo: LX.Music.MusicInfoOnline
  listId?: string | null
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<string> => {
  if (musicInfo.meta.picUrl && !isRefresh) return musicInfo.meta.picUrl
  return handleGetOnlinePicUrl({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(
    ({ url, musicInfo: targetMusicInfo, isFromCache }) => {
      // picRequest = null
      if (listId) {
        musicInfo.meta.picUrl = url
        void updateListMusics([{ id: listId, musicInfo }])
      }
      // savePic({ musicInfo, url, listId })
      return url
    }
  )
}
export const getLyricInfo = async ({
  musicInfo,
  isRefresh,
  allowToggleSource = true,
  onToggleSource = () => {},
}: {
  musicInfo: LX.Music.MusicInfoOnline
  isRefresh: boolean
  allowToggleSource?: boolean
  onToggleSource?: (musicInfo?: LX.Music.MusicInfoOnline) => void
}): Promise<LX.Player.LyricInfo> => {
  if (!isRefresh) {
    const lyricInfo = await getCachedLyricInfo(musicInfo)
    if (lyricInfo) return buildLyricInfo(lyricInfo)
  }

  // lrcRequest = music[musicInfo.source].getLyric(musicInfo)
  return handleGetOnlineLyricInfo({ musicInfo, onToggleSource, isRefresh, allowToggleSource }).then(
    async ({ lyricInfo, musicInfo: targetMusicInfo, isFromCache }) => {
      // lrcRequest = null
      if (isFromCache) return buildLyricInfo(lyricInfo)
      if (targetMusicInfo.id == musicInfo.id) void saveLyric(musicInfo, lyricInfo)
      else void saveLyric(targetMusicInfo, lyricInfo)

      return buildLyricInfo(lyricInfo)
    }
  )
}
