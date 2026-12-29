import type { ComponentType, ReactElement } from 'react'
import { Trans } from 'react-i18next'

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
// Its own props, not ComponentProps<typeof Trans>: that expands every translation key and exceeds the
// compiler's depth.
type SafeTransProps = {
  i18nKey: string
  /** The caller's `t`, whatever namespaces it loaded. */
  t?: (...args: never[]) => unknown
  values?: Record<string, unknown>
  components?: Record<string, ReactElement> | readonly ReactElement[]
  tOptions?: { interpolation?: Record<string, unknown> } & Record<string, unknown>
}

const PlainTrans = Trans as unknown as ComponentType<SafeTransProps>

export function SafeTrans({ tOptions, ...props }: SafeTransProps): ReactElement {
  const safeTOptions = {
    ...tOptions,
    interpolation: {
      ...tOptions?.interpolation,
      escapeValue: true,
    },
  }

  return <PlainTrans tOptions={safeTOptions} {...props} />
}
