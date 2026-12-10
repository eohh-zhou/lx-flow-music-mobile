import musicSearch from './musicSearch'
import songList from './songList'
import { getBilibiliData, getVideoInfo, normalizeImage, parseMusicId, pickAudioUrl } from './utils'

export default {
  musicSearch,
  hotSearch: null,
  leaderboard: null,
  singer: null,
  album: null,
  songList,
  getMusicUrl(songInfo) {
    return {
      promise: (async () => {
        const { bvid, page } = parseMusicId(songInfo.songmid)
        const video = await getVideoInfo(bvid)
        const part = video.pages?.find((p) => p.page === page) ?? video.pages?.[0]
        if (!part?.cid) throw new Error('bilibili__error_missing')
        const data = await getBilibiliData('/x/player/playurl', {
          bvid,
          cid: part.cid,
          fnval: 16,
          fnver: 0,
        })
        const url = pickAudioUrl(data.dash?.audio ?? [])
        if (!url) throw new Error('bilibili__error_audio')
        return { type: '128k', url }
      })(),
    }
  },
  async getPic(songInfo) {
    if (songInfo.img) return normalizeImage(songInfo.img)
    const { bvid } = parseMusicId(songInfo.songmid)
    return normalizeImage((await getVideoInfo(bvid)).pic)
  },
  getLyric() {
    return { promise: Promise.resolve({ lyric: '' }) }
  },
  getMusicDetailPageUrl(songInfo) {
    const { bvid, page } = parseMusicId(songInfo.songmid)
    return `https://www.bilibili.com/video/${bvid}?p=${page}`
  },
}
