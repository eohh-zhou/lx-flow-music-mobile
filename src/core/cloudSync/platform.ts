import SHA256 from 'crypto-js/sha256'
import { Buffer } from '@craftzdog/react-native-buffer'
import { NativeModules } from 'react-native'

export const sha256 = (text: string) => SHA256(text).toString()
export const byteLength = (text: string) => Buffer.byteLength(text, 'utf8')
export const uuid = (): string => NativeModules.FlowDrive.uuid()
