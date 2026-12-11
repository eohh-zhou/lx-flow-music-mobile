import { BorderRadius } from '@/theme'
import { createStyle } from '@/utils/tools'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { View, type ViewProps, Image as _Image, StyleSheet } from 'react-native'
import FastImage, { type FastImageProps } from '@d11/react-native-fast-image'
import { Icon } from './Icon'
import { useFlowColors } from '@/theme/flow'
import { useLayout } from '@/utils/hooks'
export type { OnLoadEvent } from '@d11/react-native-fast-image'

export interface ImageProps extends ViewProps {
  style: FastImageProps['style']
  url?: string | number | null
  cache?: boolean
  resizeMode?: FastImageProps['resizeMode']
  onError?: (url: string | number) => void
}


export const defaultHeaders = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
}

const EmptyPic = memo(({ style, nativeID }: { style: ImageProps['style'], nativeID: ImageProps['nativeID'] }) => {
  const c = useFlowColors()
  const { onLayout, width } = useLayout()
  const size = width * 0.36

  return (
    <View style={StyleSheet.compose({ ...styles.emptyPic, backgroundColor: c.inset }, style)} onLayout={onLayout} nativeID={nativeID}>
      <Icon name="album" rawSize={Math.max(12, size)} color={c.muted} />
    </View>
  )
})

const isLocalImageUri = (uri?: string | null): boolean => {
  if (!uri) return false
  return uri.startsWith('file://') || uri.startsWith('content://') || uri.startsWith('data:')
}

const mapResizeMode = (mode: FastImageProps['resizeMode']) => {
  switch (mode) {
    case FastImage.resizeMode.contain:
      return 'contain' as const
    case FastImage.resizeMode.stretch:
      return 'stretch' as const
    case FastImage.resizeMode.center:
      return 'center' as const
    default:
      return 'cover' as const
  }
}

const Image = memo(({ url, cache, resizeMode = FastImage.resizeMode.cover, style, onError, nativeID }: ImageProps) => {
  const [isError, setError] = useState(false)
  const handleError = useCallback(() => {
    setError(true)
    onError?.(url!)
  }, [onError, url])
  useEffect(() => {
    setError(false)
  }, [url])
  const uri = typeof url == 'number'
    ? _Image.resolveAssetSource(url).uri
    : url?.startsWith('/')
      ? 'file://' + url
      : url
  const showDefault = useMemo(() => !uri || isError, [isError, uri])
  const isLocal = useMemo(() => isLocalImageUri(uri), [uri])

  if (showDefault) {
    return <EmptyPic style={style} nativeID={nativeID} />
  }

  // Local file:// / content:// / data: URIs must NOT pass HTTP headers through FastImage/Glide,
  // because Glide wraps header-bearing URLs as GlideUrl (HTTP-only) and fails on local files.
  if (isLocal) {
    return (
      <_Image
        style={style as any}
        source={{ uri: uri! }}
        onError={handleError}
        resizeMode={mapResizeMode(resizeMode)}
        nativeID={nativeID}
      />
    )
  }

  return (
    <FastImage
      style={style}
      transition="fade"
      source={{
        uri: uri!,
        headers: defaultHeaders,
        priority: FastImage.priority.normal,
        cache: cache === false ? 'web' : 'immutable',
      }}
      onError={handleError}
      resizeMode={resizeMode}
      nativeID={nativeID}
    />
  )
}, (prevProps, nextProps) => {
  return prevProps.url == nextProps.url &&
    prevProps.style == nextProps.style &&
    prevProps.resizeMode == nextProps.resizeMode &&
    prevProps.onError == nextProps.onError &&
    prevProps.nativeID == nextProps.nativeID
})

export const getSize = (uri: string, success: (width: number, height: number) => void, failure?: (error: any) => void) => {
  _Image.getSize(uri, success, failure)
}
export const clearMemoryCache = async() => {
  return Promise.all([FastImage.clearMemoryCache(), FastImage.clearDiskCache()])
}
export default Image

const styles = createStyle({
  emptyPic: {
    borderRadius: BorderRadius.normal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    paddingLeft: 2,
  },
})
