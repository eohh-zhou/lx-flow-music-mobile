import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  BackHandler,
  DrawerLayoutAndroid,
  type DrawerLayoutAndroidProps,
  View,
  type LayoutChangeEvent,
} from 'react-native'
// import { getWindowSise } from '@/utils/tools'
import { usePageVisible, useBgPic } from '@/store/common/hook'
import commonState from '@/store/common/state'
import { useSettingValue } from '@/store/setting/hook'
import { type COMPONENT_IDS } from '@/config/constant'

interface Props extends DrawerLayoutAndroidProps {
  visibleNavNames: COMPONENT_IDS[]
  widthPercentage: number
  widthPercentageMax?: number
}

export interface DrawerLayoutFixedType {
  openDrawer: () => void
  closeDrawer: () => void
  fixWidth: () => void
}

const DrawerLayoutFixed = forwardRef<DrawerLayoutFixedType, Props>(
  ({ visibleNavNames, widthPercentage, widthPercentageMax, children, onDrawerOpen, onDrawerClose, ...props }, ref) => {
    const drawerLayoutRef = useRef<DrawerLayoutAndroid>(null)
    const [w, setW] = useState<number | `${number}%`>('100%')
    const [drawerWidth, setDrawerWidth] = useState(0)
    const changedRef = useRef({ width: 0, changed: false })
    const backSubRef = useRef<{ remove: () => void } | null>(null)

    const bgPic = useBgPic()
    const dynamicBg = useSettingValue('theme.dynamicBg')

    const detachBackHandler = useCallback(() => {
      if (backSubRef.current) {
        backSubRef.current.remove()
        backSubRef.current = null
      }
    }, [])

    const attachBackHandler = useCallback(() => {
      if (backSubRef.current) return
      backSubRef.current = BackHandler.addEventListener('hardwareBackPress', () => {
        if (commonState.componentIds.length > 1) return false
        drawerLayoutRef.current?.closeDrawer()
        return true
      })
    }, [])

    useEffect(() => detachBackHandler, [detachBackHandler])

    const handleDrawerOpen = useCallback(() => {
      attachBackHandler()
      onDrawerOpen?.()
    }, [attachBackHandler, onDrawerOpen])

    const handleDrawerClose = useCallback(() => {
      detachBackHandler()
      onDrawerClose?.()
    }, [detachBackHandler, onDrawerClose])

    const fixDrawerWidth = useCallback(() => {
      if (!changedRef.current.width) return
      changedRef.current.changed = true
      // console.log('usePageVisible', visible, changedRef.current.width)
      setW(changedRef.current.width - 1)
    }, [])

    useEffect(() => {
      // 当背景图片或动态背景设置改变时，重新渲染以修复原生 DrawerLayoutAndroid 背景丢失/黑屏的问题
      fixDrawerWidth()
    }, [bgPic, dynamicBg, fixDrawerWidth])

    // 修复 DrawerLayoutAndroid 在导航到其他屏幕再返回后无法打开的问题
    usePageVisible(
      visibleNavNames,
      useCallback(
        (visible) => {
          if (!visible || !changedRef.current.width) return
          fixDrawerWidth()
        },
        [fixDrawerWidth]
      )
    )

    useImperativeHandle(
      ref,
      () => ({
        openDrawer() {
          attachBackHandler()
          drawerLayoutRef.current?.openDrawer()
        },
        closeDrawer() {
          detachBackHandler()
          drawerLayoutRef.current?.closeDrawer()
        },
        fixWidth() {
          fixDrawerWidth()
        },
      }),
      [attachBackHandler, detachBackHandler, fixDrawerWidth]
    )

    const handleLayout = useCallback(
      (e: LayoutChangeEvent) => {
        // console.log('handleLayout', e.nativeEvent.layout.width, changedRef.current.width)
        if (changedRef.current.changed) {
          // setW(e.nativeEvent.layout.width - 1)
          setW('100%')
          changedRef.current.changed = false
        } else {
          const width = e.nativeEvent.layout.width
          if (changedRef.current.width == width) return
          changedRef.current.width = width

          // 重新设置面板宽度
          const wp = Math.floor(width * widthPercentage)
          // console.log(wp, widthPercentageMax)
          setDrawerWidth(widthPercentageMax ? Math.min(wp, widthPercentageMax) : wp)

          // 强制触发渲染以应用更改
          changedRef.current.changed = true
          setW(width - 1)
        }
      },
      [widthPercentage, widthPercentageMax]
    )

    return (
      <View onLayout={handleLayout} style={{ width: w, flex: 1 }}>
        <DrawerLayoutAndroid
          ref={drawerLayoutRef}
          keyboardDismissMode="on-drag"
          drawerWidth={drawerWidth}
          onDrawerOpen={handleDrawerOpen}
          onDrawerClose={handleDrawerClose}
          {...props}
        >
          <View style={{ marginRight: w == '100%' ? 0 : -1, flex: 1 }}>{children}</View>
        </DrawerLayoutAndroid>
      </View>
    )
  }
)

// const styles = createStyle({
//   container: {
//     flex: 1,
//   },
// })

export default DrawerLayoutFixed
