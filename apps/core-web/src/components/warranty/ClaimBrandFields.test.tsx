import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { WarrantyClaim } from '@/api/types'
import type { WarrantyClaimFields } from '@/api/warranty-brands'
import { claimFixture, jsonResponse, payloadOf } from '@/features/workshop/warranty-claims/claim-fixtures.testUtils'
import { renderEditorWithRealBrand } from '@/features/workshop/warranty-claims/WarrantyClaimEditor.brandTestUtils'
import { deWorkshop } from '@/test/de-workshop'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))

const B = deWorkshop.warranty.brand
const F = deWorkshop.warranty.field

const alpha: WarrantyClaimFields = {
  fields: [
    { key: 'vin', required: true },
    { key: 'faultCode', required: true, maxLength: 6 },
    { key: 'photo', required: true },
  ],
  values: [
    { key: 'vin', value: 'DEMO123' },
    { key: 'faultCode', value: '' },
    { key: 'photo', value: '' },
  ],
  missing: ['faultCode', 'photo'],
  warnings: [{ category: 'total', limit: '150.00', amount: '300.00' }],
  brandId: 7,
  answerFile: true,
}

/** The claim answers as saved; the fields request answers with `brand`. */
function serve(claim: WarrantyClaim, brand: WarrantyClaimFields) {
  vi.mocked(fetchWithAuth).mockReset()
  vi.mocked(fetchWithAuth).mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/fields')) return jsonResponse(brand)
    if (url.endsWith('/warranty-answers')) {
      return jsonResponse({ updated: 0, unchanged: 1, unknown: ['M-404'], skipped: [] }, 201)
    }
    const payload = init?.body ? JSON.parse(String(init.body)) : {}
    return jsonResponse({ ...claim, ...payload })
  })
}

const patches = () =>
  vi.mocked(fetchWithAuth).mock.calls.filter((call) => call[1]?.method === 'PATCH')

describe('brand fields of a claim (AUT-4583)', () => {
  it('asks only for the fields of its brand, names the gaps and saves a typed value', async () => {
    const claim = claimFixture({ claimedAmountNet: '300.00' })
    serve(claim, alpha)
    renderEditorWithRealBrand(claim)

    expect(await screen.findByRole('status')).toHaveTextContent(`${F.faultCode}, ${F.photo}`)
    expect(screen.getByLabelText(F.faultCode)).toHaveAttribute('maxlength', '6')
    expect(screen.getByLabelText(F.faultCode)).toHaveAttribute('aria-required', 'true')
    expect(screen.queryByLabelText(F.damageCode)).not.toBeInTheDocument()
    expect(screen.getByText(/Beantragt .*300,00.*150,00/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(F.faultCode), { target: { value: 'F100' } })
    await waitFor(() => expect(patches()).toHaveLength(1), { timeout: 3000 })
    expect(payloadOf(patches()[0])).toEqual({ data: { faultCode: 'F100' } })
  })

  it('shows every value in portal order with one copy button each', async () => {
    const claim = claimFixture({ claimedAmountNet: '300.00' })
    serve(claim, alpha)
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderEditorWithRealBrand(claim)

    const view = await screen.findByRole('region', { name: B.portalHeading })
    expect(within(view).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      `${F.vin}DEMO123`,
      `${F.faultCode}–`,
      `${F.photo}–`,
    ])
    fireEvent.click(within(view).getByRole('button', { name: B.copy.replace('{{name}}', F.vin) }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('DEMO123'))
    expect(within(view).getByRole('button', { name: B.copy.replace('{{name}}', F.photo) })).toBeDisabled()
  })

  it('shows nothing of this for a brand without a setting', async () => {
    const claim = claimFixture({ claimedAmountNet: '300.00' })
    serve(claim, { ...alpha, fields: [], values: [], missing: [], warnings: [] })
    renderEditorWithRealBrand(claim)

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(screen.queryByText(B.heading)).not.toBeInTheDocument()
  })

  it('asks "submitted in the portal?" and sends the number with the status', async () => {
    const claim = claimFixture({ claimedAmountNet: '300.00' })
    serve(claim, alpha)
    renderEditorWithRealBrand(claim)
    await screen.findByText(B.heading)

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.warranty.editor.markSubmitted }))
    const dialog = await screen.findByRole('dialog', { name: B.submitTitle })
    const confirm = within(dialog).getByRole('button', { name: B.confirmSubmitted })
    expect(confirm).toBeDisabled()
    expect(within(dialog).getByTestId('disabled-reason')).toHaveTextContent(B.numberMissing)
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' HR-1 ' } })
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(patches().map(payloadOf)).toContainEqual({
        status: 'SUBMITTED_EXTERNALLY',
        externalReference: 'HR-1',
      }),
    )
  })

  it('reads an answer file and lists the unknown numbers', async () => {
    const claim = claimFixture({ claimedAmountNet: '300.00' })
    serve(claim, alpha)
    renderEditorWithRealBrand(claim)

    fireEvent.click(await screen.findByRole('button', { name: B.importAnswer }))
    const dialog = await screen.findByRole('dialog', { name: B.importTitle })
    fireEvent.change(within(dialog).getByLabelText(B.importFile), {
      target: { files: [new File(['a'], 'answers.csv', { type: 'text/csv' })] },
    })

    expect(await within(dialog).findByRole('status')).toHaveTextContent('M-404')
  })
})
