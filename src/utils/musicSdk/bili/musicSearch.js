import { formatPlayTime } from '../../index'
import { getBilibiliData, normalizeImage, parseDurationText, parseTrackMetadata, stripHtml } from './utils'

const toSearchTrack = (item) => {
  const rawTitle = stripHtml(item.title)
  const uploader = stripHtml(item.author || item.owner?.name || '')
  const parsed = parseTrackMetadata(rawTitle, '', uploader)
  const durationSec = parseDurationText(item.duration)
  const img = normalizeImage(item.pic || item.cover)
  const types = [{ type: '128k', size: null }]
  const _types = { '128k': { size: null } }
  const songmid = `${item.bvid}_1`
  return {
    name: parsed.name || rawTitle,
    singer: parsed.singer || uploader || 'B站UP主',
    source: 'bili',
    songmid,
    albumName: uploader ? `B站 · ${uploader}` : 'B站音乐',
    interval: formatPlayTime(durationSec),
    img,
    lrc: null,
    types,
    _types,
    typeUrl: {},
    meta: {
      songId: songmid,
      albumName: uploader ? `B站 · ${uploader}` : 'B站音乐',
      picUrl: img,
      qualitys: types,
      _qualitys: _types,
    },
  }
}

export default {
  limit: 20,
  total: 0,
  page: 1,
  allPage: 1,

  async search(str, page = 1, limit = 20) {
    const keyword = String(str ?? '').trim()
    if (!keyword) return { list: [], allPage: 0, limit, total: 0, source: 'bili' }

    const data = await getBilibiliData(
      '/x/web-interface/search/type',
      {
        search_type: 'video',
        keyword,
        tids: 3, // 音乐分区
        page,
        page_size: limit,
        order: 'totalrank',
      },
      { withBuvid: true }
    )

    const rawList = Array.isArray(data.result) ? data.result : []
    const list = rawList
      .filter((item) => /^BV[\da-z]{10}$/i.test(item?.bvid ?? ''))
      .map(toSearchTrack)

    this.total = Number(data.numResults) || list.length
    this.page = page
    this.allPage = Number(data.numPages) || (this.total ? Math.ceil(this.total / limit) : 0)

    return {
      list,
      allPage: this.allPage,
      limit,
      total: this.total,
      source: 'bili',
    }
  },
}
