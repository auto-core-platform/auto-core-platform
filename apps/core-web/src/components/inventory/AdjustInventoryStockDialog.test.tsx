import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import deEnums from '../../../../../locales/de/enums.json'
import deInventory from '../../../../../locales/de/inventory.json'
import { AdjustInventoryStockDialog } from './AdjustInventoryStockDialog'

vi.mock('@/api/client', () => ({ API_BASE_URL: 'http://127.0.0.1:3000', fetchWithAuth: vi.fn() }))

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response
}

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AdjustInventoryStockDialog itemId="item-1" open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.includes('/locations')) {
      return Promise.resolve(jsonResponse([{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }]))
    }
    if (url.includes('/stock-by-location')) {
      return Promise.resolve(
        jsonResponse([
          { location_id: 'bin-1', location_code: 'F1', location_name: 'Fach 1', quantity_on_hand: 4, quantity_reserved: 0, last_movement_at: null },
        ]),
      )
    }
    if (url.includes('/adjustment-valuation')) {
      return Promise.resolve(
        jsonResponse({ unitCost: '12.3456', valueSource: 'AVG', canOverrideValue: false }),
      )
    }
    if (method === 'POST' && url.endsWith('/adjust')) {
      return Promise.resolve(jsonResponse({}, 204))
    }
    return Promise.resolve(jsonResponse({}))
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('AdjustInventoryStockDialog', () => {
  it.each([
    ['', deInventory.quantityField.required],
    ['0', deInventory.quantityField.zero],
    ['abc', deInventory.quantityField.unreadable],
  ])('EMPTY: WHEN the correction quantity is %j THEN the button is disabled with the reason under it', async (typed, reason) => {
    renderDialog()
    const field = await screen.findByLabelText(deInventory.dialogs.adjustStock.signedQuantity)
    if (typed) fireEvent.change(field, { target: { value: typed } })

    const button = screen.getByRole('button', { name: deInventory.actions.applyAdjustment })
    expect(button).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
    expect(button).toHaveAccessibleDescription(reason)
    expect(field.closest('form')).toHaveProperty('noValidate', true)
  })

  it('shows automatic value preview and hides override when canOverrideValue is false', async () => {
    renderDialog()

    const triggers = screen.getAllByRole('combobox')
    fireEvent.click(triggers[0])
    fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))

    await waitFor(() => {
      expect(screen.getByText('€ 12,3456')).toBeInTheDocument()
      expect(screen.queryByText(/12,3456 €/)).not.toBeInTheDocument()
    })
    expect(
      screen.queryByRole('checkbox', { name: deInventory.dialogs.adjustStock.overrideToggle }),
    ).not.toBeInTheDocument()
  })

  it('requires note when reason is OTHER and submits enum + note', async () => {
    const postBodies: unknown[] = []
    vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/locations')) {
        return Promise.resolve(jsonResponse([{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }]))
      }
      if (url.includes('/stock-by-location')) return Promise.resolve(jsonResponse([]))
      if (url.includes('/adjustment-valuation')) {
        return Promise.resolve(
          jsonResponse({ unitCost: '10.0000', valueSource: 'LAST_EK', canOverrideValue: true }),
        )
      }
      if (method === 'POST' && url.endsWith('/adjust')) {
        postBodies.push(JSON.parse(String(init?.body ?? '{}')))
        return Promise.resolve(jsonResponse({}, 204))
      }
      return Promise.resolve(jsonResponse({}))
    })

    renderDialog()

    const triggers = screen.getAllByRole('combobox')
    fireEvent.click(triggers[0])
    fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))

    fireEvent.change(screen.getByLabelText(deInventory.dialogs.adjustStock.signedQuantity), {
      target: { value: '2' },
    })

    const reasonTrigger = screen.getAllByRole('combobox')[1]
    fireEvent.click(reasonTrigger)
    fireEvent.click(await screen.findByRole('option', { name: deEnums.stockAdjustmentReason.OTHER }))

    // Submit without note -> must not POST
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))
    expect(postBodies).toHaveLength(0)

    fireEvent.change(screen.getByLabelText(deInventory.dialogs.adjustStock.note), {
      target: { value: 'Sonderfall' },
    })
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))

    await waitFor(() => expect(postBodies).toHaveLength(1))
    expect(postBodies[0]).toMatchObject({
      locationId: 'bin-1',
      quantity: 2,
      reason: 'OTHER',
      note: 'Sonderfall',
    })
  })

  it('shows the on-hand quantity at the quantity field when the correction goes below zero', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
      const url = String(input)
      if (url.includes('/locations')) {
        return Promise.resolve(jsonResponse([{ id: 'bin-1', name: 'Regal A, Fach 02', code: 'F2', type: 'bin' }]))
      }
      if (url.includes('/stock-by-location')) return Promise.resolve(jsonResponse([]))
      if (url.includes('/adjustment-valuation')) {
        return Promise.resolve(jsonResponse({ unitCost: '1.0000', valueSource: 'AVG', canOverrideValue: false }))
      }
      if ((init?.method ?? 'GET') === 'POST' && url.endsWith('/adjust')) {
        return Promise.resolve(
          jsonResponse(
            {
              statusCode: 400,
              code: 'STOCK_ADJUST_INSUFFICIENT_ON_HAND',
              message: 'Adjustment would take the bin below zero.',
              locationName: 'Regal A, Fach 02',
              available: '4',
            },
            400,
          ),
        )
      }
      return Promise.resolve(jsonResponse({}))
    })
    renderDialog()

    fireEvent.click(screen.getAllByRole('combobox')[0])
    fireEvent.click(await screen.findByRole('option', { name: 'F2 — Regal A, Fach 02' }))
    const quantity = screen.getByLabelText(deInventory.dialogs.adjustStock.signedQuantity)
    fireEvent.change(quantity, { target: { value: '-100' } })
    fireEvent.click(screen.getAllByRole('combobox')[1])
    fireEvent.click(await screen.findByRole('option', { name: deEnums.stockAdjustmentReason.SHRINKAGE }))
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Am Platz Regal A, Fach 02 liegen nur 4 Stk.')
    expect(alert.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/)
    expect(quantity).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(quantity, { target: { value: '-2' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows the reserved quantity and links the holding orders when a count below it is rejected (AUT-3123)', async () => {
    vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
      const url = String(input)
      if (url.includes('/locations')) {
        return Promise.resolve(jsonResponse([{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }]))
      }
      if (url.includes('/stock-by-location')) {
        return Promise.resolve(
          jsonResponse([
            { location_id: 'bin-1', location_code: 'F1', location_name: 'Fach 1', quantity_on_hand: 13, quantity_reserved: 2, last_movement_at: null },
          ]),
        )
      }
      if (url.includes('/adjustment-valuation')) {
        return Promise.resolve(
          jsonResponse({ unitCost: '1.0000', valueSource: 'AVG', quantityOnHand: '13', canOverrideValue: false }),
        )
      }
      if ((init?.method ?? 'GET') === 'POST' && url.endsWith('/adjust')) {
        return Promise.resolve(
          jsonResponse(
            {
              statusCode: 400,
              code: 'STOCK_ADJUST_BELOW_RESERVED',
              message: 'Adjustment would take the bin below its reserved quantity.',
              locationName: 'Fach 1',
              reserved: '2',
              orderNumbers: 'WO-1001',
              orderIds: 'wo-1',
            },
            400,
          ),
        )
      }
      return Promise.resolve(jsonResponse({}))
    })
    renderDialog()

    fireEvent.click(screen.getAllByRole('combobox')[0])
    fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))
    expect(await screen.findByTestId('adjust-reserved-stock')).toHaveTextContent('Reserviert: 2')
    fireEvent.change(screen.getByLabelText(deInventory.dialogs.adjustStock.signedQuantity), { target: { value: '-12' } })
    fireEvent.click(screen.getAllByRole('combobox')[1])
    fireEvent.click(await screen.findByRole('option', { name: deEnums.stockAdjustmentReason.SHRINKAGE }))
    fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))

    expect(await screen.findByRole('alert')).toHaveTextContent('2 Stk. am Platz Fach 1 sind reserviert (WO-1001)')
    expect(screen.getByRole('link', { name: 'WO-1001' })).toHaveAttribute('href', '/workshop/orders/wo-1')
  })

  describe('counted quantity mode (AUT-1469)', () => {
    const conflictBody = {
      statusCode: 409,
      code: 'STOCK_ADJUST_COUNT_CONFLICT',
      message: 'Bin stock changed since the count dialog was opened.',
      locationName: 'Fach 1',
      available: '7',
    }

    function mockCountApi(postBodies: unknown[], answer: Response | null = null) {
      vi.mocked(fetchWithAuth).mockImplementation((input, init) => {
        const url = String(input)
        if (url.includes('/locations')) {
          return Promise.resolve(jsonResponse([{ id: 'bin-1', name: 'Fach 1', code: 'F1', type: 'bin' }]))
        }
        if (url.includes('/stock-by-location')) {
          return Promise.resolve(jsonResponse([]))
        }
        if (url.includes('/adjustment-valuation')) {
          return Promise.resolve(
            jsonResponse({ quantityOnHand: '8', unitCost: '2.0000', valueSource: 'AVG', canOverrideValue: false }),
          )
        }
        if ((init?.method ?? 'GET') === 'POST' && url.endsWith('/adjust')) {
          postBodies.push(JSON.parse(String(init?.body ?? '{}')))
          return Promise.resolve(answer ?? jsonResponse({}, 204))
        }
        return Promise.resolve(jsonResponse({}))
      })
    }

    async function pickCountedSix() {
      fireEvent.click(screen.getAllByRole('combobox')[0])
      fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))
      fireEvent.click(screen.getAllByRole('combobox')[1])
      fireEvent.click(
        await screen.findByRole('option', { name: deEnums.stockAdjustmentReason.INVENTORY_COUNT }),
      )
      fireEvent.change(screen.getByLabelText(deInventory.dialogs.adjustStock.countedQuantity), {
        target: { value: '6' },
      })
    }

    it('EMPTY: WHEN the counted quantity is negative THEN the button is disabled with the reason under it', async () => {
      mockCountApi([])
      renderDialog()
      await pickCountedSix()
      fireEvent.change(screen.getByLabelText(deInventory.dialogs.adjustStock.countedQuantity), { target: { value: '-2' } })

      expect(screen.getByRole('button', { name: deInventory.actions.applyAdjustment })).toBeDisabled()
      expect(screen.getByTestId('disabled-reason')).toHaveTextContent(deInventory.quantityField.negative)
    })

    it('defaults to counted quantity for Inventurdifferenz, shows current stock and difference, and books the counted quantity', async () => {
      const postBodies: unknown[] = []
      mockCountApi(postBodies)
      renderDialog()
      await pickCountedSix()

      expect(await screen.findByTestId('adjust-count-summary')).toHaveTextContent(
        'Aktuell: 8 Stk. → Gezählt: 6 → Differenz -2',
      )
      fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))

      await waitFor(() => expect(postBodies).toHaveLength(1))
      expect(postBodies[0]).toMatchObject({
        locationId: 'bin-1',
        countedQuantity: 6,
        expectedQuantity: 8,
        reason: 'INVENTORY_COUNT',
      })
      expect(postBodies[0]).not.toHaveProperty('quantity')
    })

    it('switches back to the signed delta and sends quantity only', async () => {
      const postBodies: unknown[] = []
      mockCountApi(postBodies)
      renderDialog()
      await pickCountedSix()

      fireEvent.click(screen.getByRole('radio', { name: deInventory.dialogs.adjustStock.modeDelta }))
      fireEvent.change(screen.getByLabelText(deInventory.dialogs.adjustStock.signedQuantity), {
        target: { value: '-2' },
      })
      fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))

      await waitFor(() => expect(postBodies).toHaveLength(1))
      expect(postBodies[0]).toMatchObject({ quantity: -2 })
      expect(postBodies[0]).not.toHaveProperty('countedQuantity')
    })

    it('shows the conflict with the current stock at the field and does not close', async () => {
      const postBodies: unknown[] = []
      mockCountApi(postBodies, jsonResponse(conflictBody, 409))
      renderDialog()
      await pickCountedSix()
      fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))

      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('Bestand an Fach 1 jetzt 7 Stk. – neu zählen')
      expect(postBodies).toHaveLength(1)
    })

    it('does not post when nothing was counted yet', async () => {
      const postBodies: unknown[] = []
      mockCountApi(postBodies)
      renderDialog()
      fireEvent.click(screen.getAllByRole('combobox')[0])
      fireEvent.click(await screen.findByRole('option', { name: 'F1 — Fach 1' }))
      fireEvent.click(screen.getAllByRole('combobox')[1])
      fireEvent.click(
        await screen.findByRole('option', { name: deEnums.stockAdjustmentReason.INVENTORY_COUNT }),
      )
      fireEvent.click(screen.getByRole('button', { name: deInventory.actions.applyAdjustment }))
      expect(postBodies).toHaveLength(0)
    })
  })
})
