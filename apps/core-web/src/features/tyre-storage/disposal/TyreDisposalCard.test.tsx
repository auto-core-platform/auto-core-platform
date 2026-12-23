import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { TyreDisposal } from '@/api/tyre-disposal'
import type { TyreSet } from '@/api/tyre-storage'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../../locales/de/inventory.json'
import { TyreDisposalCard } from './TyreDisposalCard'

const { query, step, upload, refetch, toastError } = vi.hoisted(() => ({
  query: { data: undefined as unknown, isError: false },
  step: vi.fn(), upload: vi.fn(), refetch: vi.fn(), toastError: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: toastError } }))
vi.mock('@/api/tyre-disposal', () => ({
  useTyreDisposal: () => ({ ...query, refetch }),
  useTyreDisposalStep: () => ({ mutateAsync: step, isPending: false }),
  useUploadTyreSetDocument: () => ({ mutateAsync: upload, isPending: false }),
}))
registerGermanUiForTests()

const T = deInventory.tyreStorage.disposal
const record = {
  state: 'PENDING', reason: 'abgefahren', consentType: 'VERBAL', consentDate: '2026-01-05', consentTime: '14:30',
  personName: 'Markus Gruber', staffName: 'Sara', earliestDisposalOn: '2026-01-19', confirmationSent: true,
} as const
const EMPTY: TyreDisposal = { record: null, canComplete: false, canRevert: false, revertAsManager: false, documents: [] }

afterEach(cleanup)
beforeEach(() => {
  query.isError = false
  query.data = { ...EMPTY, record }
  step.mockReset().mockResolvedValue({})
  upload.mockReset().mockResolvedValue({})
  refetch.mockReset()
  toastError.mockReset()
})

function renderCard(status: TyreSet['status'] = 'IN_STORAGE') {
  return render(<TyreDisposalCard tyreSet={{ id: 'set-1', label: 'Winter', status } as TyreSet} access={accessForRole('ADMIN')} />)
}

describe('TyreDisposalCard', () => {
  it('shows the mark with its free date and keeps disposal disabled while the period runs', async () => {
    renderCard()
    expect(await screen.findByText(/frei ab 19\.01\.2026/)).toBeVisible()
    const complete = screen.getByRole('button', { name: T.completeNow })
    expect(complete).toBeDisabled()
    expect(complete).toHaveAccessibleDescription(T.blocked.waiting)
  })

  it('says when the confirmation is not sent yet', async () => {
    query.data = { ...EMPTY, record: { ...record, confirmationSent: false } }
    renderCard()
    expect(await screen.findByRole('button', { name: T.completeNow })).toHaveAccessibleDescription(T.blocked.notSent)
  })

  it('records an objection and disposes once the period is over', async () => {
    query.data = { ...EMPTY, record, canComplete: true }
    renderCard()
    fireEvent.click(await screen.findByRole('button', { name: T.objection }))
    await waitFor(() => expect(step).toHaveBeenCalledWith('objection'))
    fireEvent.click(screen.getByRole('button', { name: T.completeNow }))
    await waitFor(() => expect(step).toHaveBeenCalledWith('complete'))
  })

  it.each([[false, T.undo], [true, T.reinstate]])('takes a disposal back (management: %s)', async (revertAsManager, label) => {
    query.data = { ...EMPTY, record: { ...record, state: 'DISPOSED' }, canRevert: true, revertAsManager }
    renderCard('DISPOSED')
    fireEvent.click(await screen.findByRole('button', { name: label }))
    await waitFor(() => expect(step).toHaveBeenCalledWith('revert'))
  })

  it("files the disposer's proof on a disposed set and links the documents", async () => {
    query.data = {
      ...EMPTY,
      documents: [{ id: 'd1', kind: 'CONSENT', filename: 'ok.pdf', createdAt: '2026-01-05T10:00:00Z', url: 'https://files.example/ok' }],
    }
    renderCard('DISPOSED')
    expect(await screen.findByRole('link', { name: `${T.kind.CONSENT}: ok.pdf` })).toHaveAttribute('href', 'https://files.example/ok')
    const file = new File(['%PDF'], 'nachweis.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByTestId('tyre-disposal-proof-input'), { target: { files: [file] } })
    await waitFor(() => expect(upload).toHaveBeenCalledWith({ file, kind: 'DISPOSER_PROOF' }))
  })

  it('reports a refused step', async () => {
    step.mockRejectedValue(new Error('Abgelehnt'))
    renderCard()
    fireEvent.click(await screen.findByRole('button', { name: T.objection }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(T.failed))
  })

  it('renders nothing for a stored set without a record', () => {
    query.data = EMPTY
    const { container } = renderCard()
    expect(container).toBeEmptyDOMElement()
  })

  it('offers a retry when the data cannot be loaded', async () => {
    query.isError = true
    query.data = undefined
    renderCard()
    expect(await screen.findByRole('alert')).toHaveTextContent(T.loadFailed)
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(refetch).toHaveBeenCalledOnce()
  })
})
