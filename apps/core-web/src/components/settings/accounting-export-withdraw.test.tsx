import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AccountingExportDetailDto } from '@/api/useAccountingExports'
import deSettings from '../../../../../locales/de/settings.json'
import { ExportRunWithdraw, WithdrawnNotice } from './accounting-export-withdraw'

const texts = deSettings.accountingExport.withdraw
const mutateAsync = vi.fn()
const allowed = vi.hoisted(() => ({ value: true }))

vi.mock('@/api/useAccountingExports', () => ({
  useWithdrawAccountingExport: () => ({ mutateAsync, isPending: false }),
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/access/access', async (original) => ({
  ...(await original<typeof import('@/access/access')>()),
  can: () => allowed.value,
}))

afterEach(() => {
  cleanup()
  mutateAsync.mockReset()
  allowed.value = true
})

const run = { id: 'run-1', withdrawnAt: null, withdrawnReason: null, withdrawnByName: null }
const withdrawn = {
  ...run,
  withdrawnAt: '2026-10-05T09:30:00.000Z',
  withdrawnReason: 'DELETED_AT_TAX_ADVISER',
  withdrawnByName: 'Ada Admin',
}
const asRun = (value: object) => value as AccountingExportDetailDto

describe('AUT-4672: take back an export run', () => {
  it('asks for a reason before it takes the run back', async () => {
    mutateAsync.mockResolvedValue({})
    render(<ExportRunWithdraw run={asRun(run)} />)

    fireEvent.click(screen.getByRole('button', { name: texts.action }))
    const confirm = screen.getByRole('button', { name: texts.confirm })
    expect(confirm).toBeDisabled()
    expect(confirm).toHaveAccessibleDescription(texts.reasonMissing)

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: texts.reasons.NOT_IMPORTED }))
    fireEvent.click(screen.getByRole('button', { name: texts.confirm }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ reason: 'NOT_IMPORTED' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('keeps the dialog open when the server refuses', async () => {
    mutateAsync.mockRejectedValue(new Error('Take back the later run first'))
    render(<ExportRunWithdraw run={asRun(run)} />)

    fireEvent.click(screen.getByRole('button', { name: texts.action }))
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: texts.reasons.NOT_IMPORTED }))
    fireEvent.click(screen.getByRole('button', { name: texts.confirm }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('offers nothing without the permission or for a run already taken back', () => {
    allowed.value = false
    const { rerender } = render(<ExportRunWithdraw run={asRun(run)} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()

    allowed.value = true
    rerender(<ExportRunWithdraw run={asRun(withdrawn)} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('names who took a run back and why', () => {
    render(<WithdrawnNotice run={asRun(withdrawn)} />)

    expect(screen.getByTestId('accounting-export-withdrawn')).toHaveTextContent('Ada Admin')
    expect(screen.getByTestId('accounting-export-withdrawn')).toHaveTextContent(texts.reasons.DELETED_AT_TAX_ADVISER)
  })
})
