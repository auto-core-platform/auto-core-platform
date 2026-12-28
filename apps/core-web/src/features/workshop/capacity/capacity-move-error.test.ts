import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { i18n } from '@/lib/i18n'
import enWorkshop from '../../../../../../locales/en/workshop.json'
import { moveErrorMessage } from './capacity-move-error'

const TIMES = { startAt: '2026-10-13T06:00:00.000Z', endAt: '2026-10-13T14:00:00.000Z' }

async function message(lng: 'de' | 'en', error: unknown) {
  await i18n.changeLanguage(lng)
  return moveErrorMessage(error, i18n.getFixedT(lng, 'workshop'), 'Europe/Vienna')
}

const refusal = (data: Record<string, unknown>) => ({ status: 409, data })

describe('moveErrorMessage (AUT-3845)', () => {
  beforeAll(() => {
    i18n.addResourceBundle('en', 'workshop', enWorkshop, true, true)
  })

  afterAll(async () => {
    await i18n.changeLanguage('de')
  })

  const occupied = refusal({ code: 'WORKSHOP_BAY_OCCUPIED', orderNumber: 'WO-2026-0001', ...TIMES })

  it('WHEN another order holds the bay THEN order number and time are named in DE and EN', async () => {
    expect(await message('de', occupied)).toContain('von 08:00–16:00 durch WO-2026-0001 belegt')
    expect(await message('en', occupied)).toContain('WO-2026-0001')
    expect(await message('en', occupied)).toContain('08:00–16:00')
  })

  it.each(['WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST', 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS'])(
    'WHEN %s THEN the reserved time is named',
    async (code) => {
      expect(await message('de', refusal({ code, ...TIMES }))).toBe('Arbeitsplatz von 08:00–16:00 Uhr online reserviert')
      expect(await message('en', refusal({ code, ...TIMES }))).toBe('Bay reserved online from 08:00–16:00')
    },
  )

  it('WHEN the 409 carries no window THEN the short occupied text stays', async () => {
    expect(await message('de', refusal({ code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST' }))).toBe('Arbeitsplatz zu dieser Zeit belegt')
  })

  it('WHEN the failure is no conflict THEN the general failure text is shown', async () => {
    expect(await message('de', { status: 500 })).toBe('Verschieben fehlgeschlagen')
  })
})
