// @vitest-environment node
import type { TFunction } from 'i18next'
import { expect, it } from 'vitest'

/**
 * Checked by `npm run typecheck`, not at runtime: an unused `@ts-expect-error` fails there. `npm run i18n:check`
 * does not report wrong keys, so the signatures in `i18n-types.d.ts` must never accept one.
 */
export function wrongCalls(t: TFunction<'workshop'>, all: TFunction<['common', 'workshop']>, text: string) {
  // @ts-expect-error unknown key
  t('quickRegister.unknown')
  // @ts-expect-error unknown key with options
  t('quickRegister.unknown', { name: 'a' })
  // @ts-expect-error a group of texts, not a text
  t('quickRegister')
  // @ts-expect-error any string, without a default value
  t(text)
  // @ts-expect-error unknown key in the namespace of the options
  all('quickRegister.unknown', { ns: 'workshop' })
  // @ts-expect-error key of another namespace without its prefix
  all('quickRegister.error')
  // @ts-expect-error unknown key with a namespace prefix
  all('workshop:quickRegister.unknown')
  // @ts-expect-error `count` is a number
  all('quickRegister.error', { ns: 'workshop', count: text })
}

export function validCalls(t: TFunction<'workshop'>, all: TFunction<['common', 'workshop']>, text: string): string[] {
  return [
    t('quickRegister.error'),
    t('quickRegister.error', { name: 'a' }),
    t(text, { defaultValue: '' }),
    all('workshop:quickRegister.error'),
    all('quickRegister.error', { ns: 'workshop' }),
  ]
}

it('passes keys and options through unchanged', () => {
  const t = ((key: string) => key) as unknown as TFunction<'workshop'> & TFunction<['common', 'workshop']>
  expect(validCalls(t, t, 'some.key')).toEqual([
    'quickRegister.error',
    'quickRegister.error',
    'some.key',
    'workshop:quickRegister.error',
    'quickRegister.error',
  ])
})
