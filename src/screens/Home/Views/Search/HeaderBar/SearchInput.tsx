import { useCallback, useRef, forwardRef, useImperativeHandle, useState } from 'react'
// import { StyleSheet } from 'react-native'
import { useFlowColors } from '@/theme/flow'
import Input, { type InputType, type InputProps } from '@/components/common/Input'

export interface SearchInputProps {
  onChangeText: (text: string) => void
  onSubmit: (text: string) => void
  onBlur: () => void
  onTouchStart: () => void
}

export interface SearchInputType {
  setText: (text: string) => void
  getText: () => string
  focus: () => void
  blur: () => void
}

export default forwardRef<SearchInputType, SearchInputProps>(
  ({ onChangeText, onSubmit, onBlur, onTouchStart }, ref) => {
    const c = useFlowColors()
    const [text, setText] = useState('')
    const textRef = useRef('')
    textRef.current = text
    const inputRef = useRef<InputType>(null)

    useImperativeHandle(ref, () => ({
      getText() {
        return textRef.current.trim()
      },
      setText(nextText) {
        textRef.current = nextText
        setText(nextText)
      },
      focus() {
        inputRef.current?.focus()
      },
      blur() {
        inputRef.current?.blur()
      },
    }))

    const handleChangeText = (text: string) => {
      setText(text)
      onChangeText(text.trim())
    }

    const handleClearText = useCallback(() => {
      setText('')
      onChangeText('')
      onSubmit('')
    }, [onChangeText, onSubmit])

    const handleSubmit = useCallback<NonNullable<InputProps['onSubmitEditing']>>(
      ({ nativeEvent: { text } }) => {
        onSubmit(text)
      },
      [onSubmit]
    )

    return (
      <Input
        ref={inputRef}
        placeholder="搜索歌曲、歌手"
        accessibilityLabel="搜索歌曲、歌手"
        returnKeyType="search"
        multiline={false}
        numberOfLines={1}
        size={13.5}
        placeholderTextColor={c.muted}
        style={{ color: c.text }}
        value={text}
        onChangeText={handleChangeText}
        onBlur={onBlur}
        onSubmitEditing={handleSubmit}
        onClearText={handleClearText}
        onTouchStart={onTouchStart}
        clearBtn={Boolean(text)}
      />
    )
  }
)
