import type { Namespace, ParseKeys, TOptions } from 'i18next'
import type { ReactElement } from 'react'
import { Trans, type TransProps } from 'react-i18next'

type SafeTOptions = TOptions & { context?: undefined }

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
export function SafeTrans<Key extends ParseKeys<Ns>, Ns extends Namespace = 'common'>({
  tOptions,
  ...props
}: TransProps<Key, Ns, undefined, undefined, SafeTOptions>): ReactElement {
  // Typed by the caller's namespace: `ComponentProps<typeof Trans>` expands every key of every namespace, which
  // the compiler gives up on (TS2589).
  const safeTOptions = {
    ...tOptions,
    interpolation: {
      ...tOptions?.interpolation,
      escapeValue: true,
    },
  }

  return <Trans<Key, Ns, undefined, undefined, SafeTOptions> tOptions={safeTOptions} {...props} />
}
