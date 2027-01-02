import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import type { SignatureOptions } from '@/api/estimate-signature'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { EstimateSendDialog } from './EstimateSendDialog'

const OPTIONS: SignatureOptions = {
  connection: 'READY',
  tablets: [{ id: 't1', name: 'Tablet', active: true, type: 'CLIENT' }],
  tabletsUnavailable: false,
  defaultClientId: 't1',
  customerHasEmail: true,
}

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/estimate-signature', () => ({ useSignatureOptions: () => ({ data: OPTIONS }) }))
vi.mock('@/api/customers', () => ({
  useCustomer: () => ({ data: { email: 'erika@example.test', contact_email_ok: true }, isLoading: false }),
  useUpdateCustomer: () => ({ mutateAsync: vi.fn() }),
}))
vi.mock('@/components/workshop/EstimatePrivacyAlongside', () => ({
  useEstimatePrivacyAlongside: () => ({ after: (send: unknown) => send }),
  EstimatePrivacyAlongsideHint: () => null,
}))
vi.mock('@/features/workshop/useEstimateSendGate', () => ({
  useEstimateSendGate: () => ({ reason: null, saving: false, invalid: false }),
}))

const TABLET = 'Am Tablet'
const LINKS = ['Link per E-Mail', 'Link übergeben']
const REASON = 'Kunde war nicht im Betrieb.'

function renderDialog(props: {
  intakeQuestionRequired?: boolean
  remoteLinkBlocked?: boolean
  remoteLinkOrderPossible?: boolean
}) {
  render(
    <MemoryRouter>
      <EstimateSendDialog
        version={{ id: 'v1', version: 1 } as WorkshopEstimateVersionSummary}
        customer={null}
        isSending={false}
        onSend={vi.fn()}
        onClose={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  )
}

const button = (name: string) => screen.getByRole('button', { name: new RegExp(name) }) as HTMLButtonElement

describe('signing links in the send dialog (AUT-3885)', () => {
  afterEach(cleanup)

  it('WHEN the advisor answers "Nein" THEN both link buttons are locked with a reason and the tablet stays open', () => {
    renderDialog({ intakeQuestionRequired: true })

    fireEvent.click(screen.getByRole('radio', { name: 'Nein' }))

    for (const name of LINKS) expect(button(name).disabled).toBe(true)
    expect(screen.getAllByText(REASON)).toHaveLength(2)
    expect(button(TABLET).disabled).toBe(false)
  })

  it('WHEN the stored answer blocks the order THEN the link buttons are locked without a question', () => {
    renderDialog({ remoteLinkBlocked: true })

    for (const name of LINKS) expect(button(name).disabled).toBe(true)
    expect(button(TABLET).disabled).toBe(false)
  })

  it('WHEN the advisor answers "Ja" THEN the link buttons work', () => {
    renderDialog({ intakeQuestionRequired: true })

    fireEvent.click(screen.getByRole('radio', { name: 'Ja' }))

    for (const name of LINKS) expect(button(name).disabled).toBe(false)
    expect(screen.queryByText(REASON)).toBeNull()
  })

  it('WHEN no online order is possible THEN the hint on "Nein" says so', () => {
    renderDialog({ intakeQuestionRequired: true })

    expect(screen.getByText('Bei Nein kein Online-Auftrag.')).toBeTruthy()
    expect(screen.queryByText('Bei Nein: Online-Auftrag mit Widerrufsrecht.')).toBeNull()
  })

  it('AUT-4239: WHEN the workshop has withdrawal texts THEN the hint offers the order and the link stays locked for signing', () => {
    renderDialog({ intakeQuestionRequired: true, remoteLinkOrderPossible: true })

    expect(screen.getByText('Bei Nein: Online-Auftrag mit Widerrufsrecht.')).toBeTruthy()
    expect(screen.queryByText('Bei Nein kein Online-Auftrag.')).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Nein' }))
    for (const name of LINKS) expect(button(name).disabled).toBe(true)
  })
})
