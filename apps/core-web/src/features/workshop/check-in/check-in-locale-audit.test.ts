import { describe, expect, it } from 'vitest'
import de from '../../../../../../locales/de/workshop.json'
import en from '../../../../../../locales/en/workshop.json'

function strings(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node)
  else if (node && typeof node === 'object') Object.values(node).forEach((v) => strings(v, out))
  return out
}

// AUT-2438: no developer markers may reach the UI of the check-in wizard.
describe('check-in locale audit', () => {
  it.each([
    ['de', de],
    ['en', en],
  ] as const)('%s checkIn texts carry no TODO or placeholder markers', (_lng, bundle) => {
    const texts = strings((bundle as { checkIn: unknown }).checkIn)
    expect(texts.length).toBeGreaterThan(0)
    expect(texts.filter((t) => /TODO\(|Platzhalter-|legal-review/i.test(t))).toEqual([])
  })
})
