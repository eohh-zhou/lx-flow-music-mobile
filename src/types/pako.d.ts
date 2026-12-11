declare module 'pako' {
  export interface DeflateOptions {
    level?: number
    windowBits?: number
    memLevel?: number
    strategy?: number
    raw?: boolean
  }

  export function deflate(data: Uint8Array | string, options?: DeflateOptions): Uint8Array
  export function inflate(data: Uint8Array): Uint8Array

  const pako: {
    deflate: typeof deflate
    inflate: typeof inflate
  }
  export default pako
}
