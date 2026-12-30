import type { Namespace, ParseKeys, TOptions } from 'i18next'
import type { ReactElement } from 'react'
import { Trans, type TransProps } from 'react-i18next'

/**
 * Safe wrapper around react-i18next <Trans>.
 *
 * When global `interpolation.escapeValue` is `false`, react-i18next interpolates values
 * into the translation template before parsing AST tags. If user-controlled strings contain
 * allowed tags (e.g. <strong>, <br>, <p>, numbered slots), the AST parser would create real
 * elements or corrupt markup nesting.
 *
 * SafeTrans enforces `interpolation.escapeValue = true` during value interpolation so user
 * values are parsed as plain text nodes; <Trans> decodes the entities again after parsing, so
 * special characters (like ampersands, slashes, quotes) still render as written.
 */
export function SafeTrans<Key extends ParseKeys<Ns>, Ns extends Namespace>({
  tOptions,
  ...props
}: TransProps<Key, Ns>): ReactElement {
  // The options are typed by the key's placeholders; reading them needs only the plain shape.
  const options = tOptions as TOptions | undefined
  const safeTOptions = {
    ...options,
    interpolation: { ...options?.interpolation, escapeValue: true },
  } as typeof tOptions

  // Same component, same props: re-inferring the key types from the spread exceeds the compiler's depth.
  const TypedTrans = Trans as unknown as (transProps: TransProps<Key, Ns>) => ReactElement
  return <TypedTrans tOptions={safeTOptions} {...props} />
}
