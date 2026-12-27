const KEY_ERROR_CODES: ReadonlySet<string> = new Set([
  'CUSTOM_FIELD_KEY_INVALID',
  'CUSTOM_FIELD_KEY_CONFLICT',
  'CUSTOM_FIELD_KEY_RESERVED',
])

/** Belongs at the key field only if the user typed the key; otherwise the label caused it. */
export function isTypedKeyError(code: string | undefined, typedKey: string): boolean {
  return typedKey.trim() !== '' && code !== undefined && KEY_ERROR_CODES.has(code)
}
