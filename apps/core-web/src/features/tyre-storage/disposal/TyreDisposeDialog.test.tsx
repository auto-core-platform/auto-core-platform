import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TyreSet } from '@/api/tyre-storage'
import { registerGermanUiForTests } from '@/test/german-ui'
import deInventory from '../../../../../../locales/de/inventory.json'
import { TyreDisposeDialog } from './TyreDisposeDialog'

const { dispose, upload, toastSuccess, toastError } = vi.hoisted(() => ({
  dispose: vi.fn(), upload: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: toastError } }))
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ user: { displayName: 'Sara Berater' } }) }))
vi.mock('@/api/tyre-disposal', () => ({
  useDisposeTyreSet: () => ({ mutateAsync: dispose, isPending: false }),
  useUploadTyreSetDocument: () => ({ mutateAsync: upload, isPending: false }),
}))
registerGermanUiForTests()

const T = deInventory.tyreStorage.disposal
const tyreSet = { id: 'set-1', label: 'Winter', number: 'TS-000042', customerName: 'Markus Gruber' } as TyreSet

afterEach(cleanup)
beforeEach(() => {
  dispose.mockReset().mockResolvedValue({})
  upload.mockReset().mockResolvedValue({ id: 'doc-1' })
  toastSuccess.mockReset()
  toastError.mockReset()
})

async function renderDialog() {
  const onClose = vi.fn()
  render(<TyreDisposeDialog tyreSet={tyreSet} onClose={onClose} />)
  await screen.findByRole('dialog', { name: T.title })
  return onClose
}

function fillCommon(type: 'WRITTEN' | 'VERBAL') {
  fireEvent.change(screen.getByLabelText(T.reason), { target: { value: 'abgefahren' } })
  fireEvent.click(screen.getByRole('radio', { name: T.type[type] }))
  fireEvent.change(screen.getByLabelText(T.consentDate), { target: { value: '05.01.2026' } })
}

const chooseFile = () =>
  fireEvent.change(screen.getByLabelText(T.document), {
    target: { files: [new File(['%PDF'], 'ok.pdf', { type: 'application/pdf' })] },
  })

describe('TyreDisposeDialog', () => {
  it('starts disabled and says why under the button', async () => {
    await renderDialog()
    const button = screen.getByRole('button', { name: deInventory.actions.dispose })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription(T.blocked.reason)
    expect(screen.getByText(/Markus Gruber/)).toBeVisible()
  })

  it('files the document and then disposes on written consent', async () => {
    const onClose = await renderDialog()
    fillCommon('WRITTEN')
    expect(screen.getByRole('button', { name: deInventory.actions.dispose })).toHaveAccessibleDescription(T.blocked.document)
    chooseFile()
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.dispose }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ kind: 'CONSENT' }))
    expect(dispose).toHaveBeenCalledWith({ reason: 'abgefahren', consentType: 'WRITTEN', consentDate: '2026-01-05', documentId: 'doc-1' })
    expect(toastSuccess).toHaveBeenCalledWith(T.disposed)
  })

  it('marks the set on verbal consent with the signed-in member as staff', async () => {
    const onClose = await renderDialog()
    fillCommon('VERBAL')
    fireEvent.change(screen.getByLabelText(T.personName), { target: { value: 'Markus Gruber' } })
    fireEvent.change(screen.getByLabelText(T.consentTime), { target: { value: '1430' } })
    fireEvent.click(screen.getByRole('button', { name: T.mark }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(upload).not.toHaveBeenCalled()
    expect(dispose).toHaveBeenCalledWith(expect.objectContaining({ consentTime: '14:30', staffName: 'Sara Berater' }))
    expect(toastSuccess).toHaveBeenCalledWith(T.marked)
  })

  it('stays open on a refusal and does not file the document twice', async () => {
    dispose.mockRejectedValueOnce(new Error('Abgelehnt'))
    const onClose = await renderDialog()
    fillCommon('WRITTEN')
    chooseFile()
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.dispose }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(T.failed))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.dispose }))
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    expect(upload).toHaveBeenCalledOnce()
  })
})
