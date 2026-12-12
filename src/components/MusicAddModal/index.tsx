import { useEffect, useRef, useImperativeHandle, forwardRef, useState } from 'react'
import Modal, {
  type MusicAddModalType as ModalType,
  type MusicAddModalProps as ModalProps,
  type SelectInfo,
} from './MusicAddModal'

export interface MusicAddModalProps {
  onAdded?: ModalProps['onAdded']
}
export interface MusicAddModalType {
  show: (info: SelectInfo) => void
}

export default forwardRef<MusicAddModalType, MusicAddModalProps>(({ onAdded }, ref) => {
  const musicAddModalRef = useRef<ModalType>(null)
  const pendingInfoRef = useRef<SelectInfo | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!visible || !pendingInfoRef.current) return
    const nextInfo = pendingInfoRef.current
    pendingInfoRef.current = null
    musicAddModalRef.current?.show(nextInfo)
  }, [visible])

  useImperativeHandle(ref, () => ({
    show(listInfo) {
      if (visible && musicAddModalRef.current) {
        musicAddModalRef.current.show(listInfo)
      } else {
        pendingInfoRef.current = listInfo
        setVisible(true)
      }
    },
  }))

  return visible ? <Modal ref={musicAddModalRef} onAdded={onAdded} /> : null
})
