import { useTheme } from '@/store/theme/hook'

// Theme primaries are normalized RGB; hex also supports imported palettes.
// Use a perceptual white-text threshold (~0.42) so vibrant rose/purple/blue/green
// buttons keep crisp white ink instead of flipping to dark ink too early.
export const accentInk = (color: string) => {
  const hex = color.match(/^#([\da-f]{6})$/i)?.[1]
  const rgb = hex ? [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) : color.match(/[\d.]+/g)?.slice(0, 3).map(Number)
  if (!rgb || rgb.length !== 3) return '#FFFFFF'
  const [r, g, b] = rgb.map(value => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#101114' : '#FFFFFF'
}

export const useFlowColors = () => {
  const theme = useTheme()
  const background = theme.isDark ? '#101114' : '#FCFAFC'
  const surface = theme.isDark ? '#202126' : '#FFFFFF'
  const inset = theme.isDark ? '#292A31' : '#F0F0F4'
  const tint = theme['c-primary-alpha-900']
  return {
    dark: theme.isDark,
    background,
    bg: background,
    surface,
    glass: theme.isDark ? '#23242DEB' : '#FFFFFFCC',
    glassLine: theme.isDark ? '#FFFFFF18' : '#FFFFFFE8',
    inset,
    card: inset,
    text: theme.isDark ? '#F6F6F8' : '#202127',
    muted: theme.isDark ? '#A4A5B1' : '#777985',
    line: theme.isDark ? '#32333B' : '#E8E8EE',
    accent: theme['c-primary'],
    onAccent: accentInk(theme['c-primary']),
    tint,
    accentSoft: tint,
    hero: theme.isDark ? '#34303B' : '#F2EAF1',
    heroText: theme.isDark ? '#F5EAF4' : '#453547',
  }
}
