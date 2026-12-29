import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import * as protocolApi from '@/api/loaner-protocol'
import type { LegalEntityRecord } from '@/api/site-admin'
import { changeUiLanguage, ensureNamespaceLoaded, initI18n } from '@/lib/i18n'
import settingsDe from '../../../../../locales/de/settings.json'
import { LoanerTermsCard } from './LoanerTermsCard'

const role = vi.hoisted(() => ({ current: 'ADMIN' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role.current as never) }))
vi.mock('@/api/loaner-protocol')

const texts = settingsDe.legalEntities.loanerTerms
const entity = { id: 'le-1' } as LegalEntityRecord
const approve = vi.fn()
const load = (result: object) =>
  vi.mocked(protocolApi.useLoanerTerms).mockReturnValue(result as ReturnType<typeof protocolApi.useLoanerTerms>)

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const submit = () => fireEvent.click(screen.getByRole('button', { name: texts.approve }))

describe('LoanerTermsCard (AUT-3992)', () => {
  beforeEach(async () => {
    await initI18n()
    await changeUiLanguage('de')
    await ensureNamespaceLoaded('settings')
    role.current = 'ADMIN'
    approve.mockReset().mockResolvedValue({ current: null })
    vi.mocked(protocolApi.useApproveLoanerTerms).mockReturnValue({ mutateAsync: approve, isPending: false } as never)
  })
  afterEach(cleanup)

  it('loads the sample text, lets the company adapt it and approves it', async () => {
    load({ data: { current: null } })
    render(<LoanerTermsCard entity={entity} />)
    expect(screen.getByText(texts.none)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: texts.useSample }))
    const body = screen.getByLabelText(texts.body) as HTMLTextAreaElement
    expect(body.value).toContain('{drivers}')
    expect(body.value).not.toContain('Lasten des Kunden')

    type(texts.body, 'Unser Text')
    type(texts.deductible, '1.000')
    type(texts.freeKm, '100')
    fireEvent.click(screen.getByRole('checkbox', { name: texts.casco }))
    submit()

    await waitFor(() => expect(approve).toHaveBeenCalledTimes(1))
    expect(approve.mock.calls[0][0]).toMatchObject({
      legalEntityId: 'le-1',
      language: 'de',
      body: 'Unser Text',
      deductibleCents: 100000,
      fineProcessingCents: null,
      freeKm: 100,
      casco: true,
      vignette: false,
    })
  })

  it('does not approve an empty text or an unreadable amount', () => {
    load({ data: { current: null } })
    render(<LoanerTermsCard entity={entity} />)
    submit()
    expect(screen.getByRole('alert')).toHaveTextContent(texts.bodyRequired)

    type(texts.body, 'Text')
    type(texts.deductible, '10x')
    submit()
    expect(screen.getByRole('alert')).toHaveTextContent(texts.amountInvalid)
    expect(approve).not.toHaveBeenCalled()
  })

  it('shows the approved version', () => {
    load({
      data: { current: { version: 2, language: 'de', body: 'Alt', approvedAt: new Date().toISOString(), deductibleCents: 50000 } },
    })
    render(<LoanerTermsCard entity={entity} />)

    expect(screen.getByText(/Freigegebene Fassung 2 vom/)).toBeInTheDocument()
    expect(screen.getByLabelText(texts.deductible)).toHaveValue('500,00')
    expect(screen.queryByRole('button', { name: texts.useSample })).toBeNull()
  })

  it('is read-only without the right to change the company', () => {
    role.current = 'ACCOUNTING'
    load({ data: { current: null } })
    render(<LoanerTermsCard entity={entity} />)

    expect(screen.queryByRole('button', { name: texts.approve })).toBeNull()
    expect(screen.queryByRole('button', { name: texts.useSample })).toBeNull()
    expect(screen.getByLabelText(texts.body)).toBeDisabled()
  })

  it('shows a load error', () => {
    load({ isError: true })
    render(<LoanerTermsCard entity={entity} />)

    expect(screen.getByRole('alert')).toHaveTextContent(texts.loadFailed)
  })
})
