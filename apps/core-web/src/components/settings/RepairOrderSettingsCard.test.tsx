import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import type { LegalEntityRecord } from '@/api/site-admin'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import deSettings from '../../../../../locales/de/settings.json'
import { RepairOrderSettingsCard } from './RepairOrderSettingsCard'

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), update: vi.fn(), role: 'ADMIN' as FixtureRole }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/api/client', () => ({ fetchWithAuth: mocks.fetch }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role) }))
vi.mock('@/api/site-admin', () => ({ useUpdateLegalEntity: () => ({ mutateAsync: mocks.update, isPending: false }) }))

registerGermanUiForTests()

const text = deSettings.legalEntities.repairOrder
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const entity = { id: 'le-1', repair_order_requirement: 'REMIND' } as LegalEntityRecord
const current = { version: 2, bodyDe: 'Synthetisch DE', bodyEn: '', approvedAt: new Date().toISOString() }

beforeEach(() => {
  mocks.role = 'ADMIN'
  mocks.update.mockResolvedValue(entity)
  mocks.fetch.mockImplementation(async (_url: string, init?: RequestInit) =>
    json({ current: init?.method === 'POST' ? { ...current, version: 3 } : current }),
  )
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const render = () => renderWithQueryClient(<RepairOrderSettingsCard entity={entity} onSaved={vi.fn()} />)

describe('RepairOrderSettingsCard (AUT-4909)', () => {
  it('says that no legal text ships and saves the requirement', async () => {
    render()
    expect(screen.getByText(text.noLegalText)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: text.requirements.REMIND })).toBeChecked()

    fireEvent.click(screen.getByRole('radio', { name: text.requirements.REQUIRED }))

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ id: 'le-1', repairOrderRequirement: 'REQUIRED' }))
  })

  it('approves both languages as a new version', async () => {
    render()
    fireEvent.change(await screen.findByLabelText(text.bodyEn), { target: { value: 'Synthetic EN' } })
    fireEvent.click(screen.getByRole('button', { name: text.approve }))

    await waitFor(() => expect(screen.getByText(/Version 3/)).toBeInTheDocument())
    expect(mocks.fetch).toHaveBeenCalledWith(
      '/api/workshop/repair-order-terms?legalEntityId=le-1',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ bodyDe: 'Synthetisch DE', bodyEn: 'Synthetic EN' }) }),
    )
  })

  it('is read only without the right to change the company', async () => {
    mocks.role = 'ACCOUNTING'
    render()

    expect(await screen.findByLabelText(text.bodyDe)).toBeDisabled()
    expect(screen.queryByRole('button', { name: text.approve })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: text.requirements.OFF })).toBeDisabled()
  })
})
