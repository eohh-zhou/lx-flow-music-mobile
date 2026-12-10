// All list/dislike mutations and cloud replacements share this queue. Network
// operations are performed outside it, so playback and editing remain available.
let tail: Promise<unknown> = Promise.resolve()
export function libraryTransaction<T>(operation: () => Promise<T>): Promise<T> {
  const result = tail.then(operation)
  tail = result.catch(() => {})
  return result
}

export function serializeLibraryMethods(target: object, prefix: string) {
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(target))) {
    const original = (target as any)[name]
    if (name.startsWith(prefix) && name !== 'dislike_changed' && typeof original === 'function') {
      ;(target as any)[name] = (...args: unknown[]) => libraryTransaction(() => original.apply(target, args))
    }
  }
}
