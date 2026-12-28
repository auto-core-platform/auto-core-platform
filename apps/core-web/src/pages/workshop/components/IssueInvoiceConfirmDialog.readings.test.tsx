import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initI18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import type { Invoice } from '@/api/types'
import { IssueInvoiceConfirmDialog } from './IssueInvoiceConfirmDialog'

function renderDialog(readings: { odometer_unreadable?: boolean; odometer?: number | null }) {
  render(
    <IssueInvoiceConfirmDialog
      open
      readings={readings}
      invoice={{ items: [] } as unknown as Invoice}
      totals={{ discount: 0, net: 50, tax: 0, gross: 50 }}
      isIssuing={false}
      onCancel={vi.fn()}
      onConfirm={vi.fn()}
    />,
    { wrapper: MemoryRouter },
  )
}

describe('IssueInvoiceConfirmDialog with km not readable (AUT-3912)', () => {
  beforeEach(async () => {
    await initI18n()
  })
  afterEach(cleanup)

  it('WHEN km are still missing THEN issuing reminds of them', () => {
    renderDialog({ odometer_unreadable: true, odometer: null })
    expect(screen.getByTestId('issue-confirm-missing-readings')).toHaveTextContent(deWorkshop.orderHeader.intakeValues.missingOdometer)
    expect(screen.getByRole('button', { name: deWorkshop.checkoutSummary.issue })).toBeEnabled()
  })

  it('WHEN km were added later THEN there is no reminder', () => {
    renderDialog({ odometer_unreadable: true, odometer: 91000 })
    expect(screen.queryByTestId('issue-confirm-missing-readings')).not.toBeInTheDocument()
  })
})
