import { useEffect, useState } from 'react'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import Text from '@/components/common/Text'
import { SvgIcon } from '@/components/common/SvgIcon'
import { useFlowColors } from '@/theme/flow'
import { setNavActiveId } from '@/core/common'
import { getListeningStats, initListeningStats, onListeningStats } from '@/core/player/listeningStats'
import { listeningHours } from '@/core/player/listeningMetrics'

export default function ListeningSummary({ start, end }: { start: string; end: string }) {
  const [, render] = useState(0)
  const c = useFlowColors()
  useEffect(() => {
    let mounted = true
    void initListeningStats()
      .then(() => {
        if (mounted) render((x) => x + 1)
      })
      .catch(() => {})
    const unsubscribe = onListeningStats(() => render((x) => x + 1))
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  const ledger = getListeningStats()
  const days = Object.entries(ledger).filter(([date]) => date >= start && date <= (end || start))
  const seconds = days.reduce((sum, [, day]) => sum + day.seconds, 0)
  const tracks = new Set(days.flatMap(([, day]) => Object.keys(day.tracks)))
  const singers: Record<string, number> = {}
  for (const [, day] of days) {
    for (const item of Object.values(day.tracks)) {
      singers['artist:' + item.singer] = (singers['artist:' + item.singer] || 0) + item.seconds
    }
  }
  const favorite = Object.entries(singers).sort((a, b) => b[1] - a[1])[0]?.[0].slice(7)

  return (
    <View style={{ paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8, gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          [listeningHours(seconds), '收听小时'],
          [String(tracks.size), '听过歌曲'],
          [String(days.length), '收听天数'],
        ].map(([value, label]) => (
          <View
            key={label}
            style={{
              flex: 1,
              padding: 12,
              borderRadius: 16,
              backgroundColor: c.glass,
              borderColor: c.glassLine,
              borderWidth: StyleSheet.hairlineWidth,
            }}
          >
            <Text size={20} color={c.accent} style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {value}
            </Text>
            <Text size={11} color={c.muted} style={{ marginTop: 2 }}>
              {label}
            </Text>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Text size={12} color={c.muted} numberOfLines={1} style={{ flex: 1 }}>
          {favorite ? `最常听的歌手：${favorite}` : '实际收听时长从播放歌曲起自动累计'}
        </Text>
        <TouchableOpacity
          onPress={() => setNavActiveId('nav_listening')}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 12,
            backgroundColor: c.accentSoft,
          }}
        >
          <SvgIcon name="chart" size={13} color={c.accent} />
          <Text size={11} color={c.accent} style={{ fontWeight: '700' }}>
            完整听歌档案 ›
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}
