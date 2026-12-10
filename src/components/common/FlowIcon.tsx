import { Icon } from './Icon'
import { SvgIcon } from './SvgIcon'

export default ({ name, size = 22, color }: { name: string; size?: number; color: string }) => (
  name.startsWith('svg:')
    ? <SvgIcon name={name.slice(4)} rawSize={size} color={color} />
    : <Icon name={name} rawSize={size} color={color} />
)
