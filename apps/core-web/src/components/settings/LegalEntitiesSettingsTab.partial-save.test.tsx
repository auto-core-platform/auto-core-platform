import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { LegalEntityRecord, UpdateLegalEntityPayload } from '@/api/site-admin'
import deSettings from '../../../../../locales/de/settings.json'
import { registerGermanUiForTests } from '@/test/german-ui'

import { LegalEntitiesSettingsTab } from './LegalEntitiesSettingsTab'

const server = vi.hoisted(() => ({
  stored: {} as Record<string, unknown>,
  bodies: [] as Record<string, unknown>[],
  releaseFirst: () => {},
}))

/** Stores what the PATCH names, like the API; the first answer waits for `releaseFirst`. */
const mutateAsync = vi.hoisted(() => async ({ id, ...body }: UpdateLegalEntityPayload) => {
  server.bodies.push(body)
  if (server.bodies.length === 1) {
    await new Promise<void>((resolve) => {
      server.releaseFirst = resolve
    })
  }
  const columns: Record<string, string> = { paymentTermsDays: 'payment_terms_days' }
  for (const [key, value] of Object.entries(body)) server.stored[columns[key] ?? key] = value
  return { ...server.stored, id }
})

const entities = vi.hoisted(() => [
  {
    id: 'le-1',
    tenant_id: 't1',
    name: 'Erste GmbH',
    country_iso: 'AT',
    is_active: true,
    iban: 'AT483200000012345864',
    phone: null,
    email: null,
    payment_terms_days: 14,
    seller_readiness: { is_ready: false, missing_fields: [] },
  },
])

vi.mock('@/api/site-admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/site-admin')>()
  const idle = { mutateAsync: vi.fn(), isPending: false }
  return {
    ...actual,
    useLegalEntities: () => ({ data: entities as unknown as LegalEntityRecord[], isLoading: false }),
    useCreateLegalEntity: () => idle,
    useUpdateLegalEntity: () => ({ mutateAsync, isPending: false }),
    useAccountingProfile: () => ({ data: undefined, isLoading: true }),
    useAccountingProfiles: () => [],
    useUpdateAccountingProfile: () => idle,
  }
})
vi.mock('@/components/settings/document-branding/DocumentBrandingSettings', () => ({
  DocumentBrandingSettings: () => null,
}))
vi.mock('@/components/settings/document-branding/OutdatedFooterNotice', () => ({ OutdatedFooterNotice: () => null }))
vi.mock('@/components/settings/legal-entity-bank-accounts', () => ({ LegalEntityBankAccounts: () => null }))
vi.mock('@/components/settings/ShopSuppliesCard', () => ({ ShopSuppliesCard: () => null }))

registerGermanUiForTests()

const fields = deSettings.legalEntities.seller.fields
const OTHER_IBAN = 'DE89370400440532013000'

const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label, { exact: true })
const type = (label: string, value: string) => fireEvent.change(input(label), { target: { value } })
/** Lets the autosave debounce pass. */
const debounce = () => act(() => vi.advanceTimersByTimeAsync(1000))
const release = () =>
  act(async () => {
    server.releaseFirst()
    await vi.advanceTimersByTimeAsync(0)
  })

/** Opens the form, lets another admin store a new IBAN and starts a phone save that stays unanswered. */
async function startSlowPhoneSave() {
  render(
    <MemoryRouter initialEntries={['/settings/legal-entities/le-1/invoice-data']}>
      <Routes>
        <Route path="/settings/legal-entities/:entityId/:entitySection" element={<LegalEntitiesSettingsTab />} />
      </Routes>
    </MemoryRouter>,
  )
  server.stored.iban = OTHER_IBAN
  type(fields.phone, '+43 316 1')
  await debounce()
}

beforeEach(() => {
  vi.useFakeTimers()
  server.stored = { ...entities[0] }
  server.bodies = []
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('seller autosave while a save is running (AUT-3391)', () => {
  it('sends only the second field and keeps the other admin IBAN', async () => {
    await startSlowPhoneSave()
    type(fields.email, 'office@example.com')
    await debounce()
    await release()

    expect(server.bodies).toEqual([{ phone: '+43 316 1' }, { email: 'office@example.com' }])
    expect(server.stored.iban).toBe(OTHER_IBAN)
    expect(input(fields.iban).value).toBe(OTHER_IBAN)
  })

  it('saves a value reverted before the answer arrives', async () => {
    await startSlowPhoneSave()
    type(fields.phone, '')
    await debounce()
    await release()

    expect(server.bodies).toEqual([{ phone: '+43 316 1' }, { phone: null }])
    expect(server.stored.iban).toBe(OTHER_IBAN)
  })

  it('takes over the answer when the last queued save has nothing left to send', async () => {
    await startSlowPhoneSave()
    type(fields.email, 'office@example.com')
    await debounce()
    type(fields.legalName, 'Neue GmbH')
    await debounce()
    await release()

    expect(server.bodies).toEqual([{ phone: '+43 316 1' }, { email: 'office@example.com', name: 'Neue GmbH' }])
    expect(screen.getByRole('heading', { name: 'Neue GmbH' })).toBeTruthy()
  })

  it('does not send a name emptied while the save was waiting', async () => {
    await startSlowPhoneSave()
    type(fields.email, 'office@example.com')
    await debounce()
    type(fields.legalName, '')
    await release()

    expect(server.bodies).toEqual([{ phone: '+43 316 1' }, { email: 'office@example.com' }])
  })
})
