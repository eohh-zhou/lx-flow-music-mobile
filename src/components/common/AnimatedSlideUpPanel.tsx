import React, { forwardRef, useImperativeHandle, useRef, useCallback, useState } from 'react'
import { Animated, Modal, View, StyleSheet, TouchableWithoutFeedback } from 'react-native'
import { useWindowSize } from '@/utils/hooks'

export interface AnimatedSlideUpPanelType {
  setVisible: (visible: boolean) => void
}

interface Props {
  children: React.ReactNode
  onHide?: () => void
}

const AnimatedSlideUpPanel = forwardRef<AnimatedSlideUpPanelType, Props>(({ children, onHide }, ref) => {
  const { height: windowHeight } = useWindowSize()
  const panelHeight = Math.max(360, Math.round(windowHeight * 0.62))
  const [isVisible, setIsVisible] = useState(false)
  const visibleRef = useRef(false)
  const animatedValue = useRef(new Animated.Value(panelHeight)).current

  const show = useCallback(() => {
    visibleRef.current = true
    animatedValue.setValue(panelHeight)
    setIsVisible(true)
    requestAnimationFrame(() => {
      Animated.timing(animatedValue, {
        toValue: 0,
        duration: 210,
        useNativeDriver: true,
      }).start()
    })
  }, [animatedValue, panelHeight])

  const hide = useCallback(() => {
    if (!visibleRef.current) return
    visibleRef.current = false
    Animated.timing(animatedValue, {
      toValue: panelHeight,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      setIsVisible(false)
      onHide?.()
    })
  }, [animatedValue, panelHeight, onHide])

  useImperativeHandle(ref, () => ({
    setVisible: (visible: boolean) => {
      if (visible) {
        show()
      } else {
        hide()
      }
    },
  }), [show, hide])

  if (!isVisible) {
    return null
  }

  return (
    <Modal
      transparent
      statusBarTranslucent
      visible={isVisible}
      animationType="none"
      onRequestClose={hide}
    >
      <View style={styles.root} pointerEvents="box-none">
        <TouchableWithoutFeedback onPress={hide}>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: 'rgba(0, 0, 0, 0.42)',
                opacity: animatedValue.interpolate({
                  inputRange: [0, panelHeight],
                  outputRange: [1, 0],
                  extrapolate: 'clamp',
                }),
              },
            ]}
          />
        </TouchableWithoutFeedback>
        <Animated.View
          style={[
            styles.panel,
            {
              height: panelHeight,
              transform: [{ translateY: animatedValue }],
            },
          ]}
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  )
})

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  panel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
})

export default AnimatedSlideUpPanel
