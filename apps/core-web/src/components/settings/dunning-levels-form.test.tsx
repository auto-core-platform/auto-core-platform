import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchWithAuth } from '@/api/client'
import type { DunningSettings } from '@/api/dunning'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { DunningLevelsForm } from './dunning-levels-form'

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('OWNER') }
})
vi.mock('@/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  fetchWithAuth: vi.fn(),
}))

const level = (number: number) => ({
  level: number,
  days_after_due: 7 + number * 14,
  days_after_previous: null,
  payment_deadline_days: 7,
  min_amount: 0,
  fee_amount_private: 0,
  postage_amount_private: null,
  consumer_fee_agb_confirmed: false,
  fee_amount_company: null,
  text_de: 'Bitte zahlen',
  text_en: 'Please pay',
})

const settings: DunningSettings = { b2b_flat_fee_enabled: false, b2b_flat_fee_amount: 40, levels: [level(0), level(1)] }

const t = (key: string) => i18n.t(`finance:dunning.settings.${key}` as 'finance:dunning.title') as string

function renderForm() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DunningLevelsForm settings={settings} />
    </QueryClientProvider>,
  )
}

const fee = (number: number) =>
  within(screen.getByTestId(`dunning-level-${number}`)).getByLabelText(t('privateFee')) as HTMLInputElement

const savedBody = () => JSON.parse(String(vi.mocked(fetchWithAuth).mock.calls[0][1]?.body))

describe('DunningLevelsForm', () => {
  beforeAll(async () => {
    await ensureNamespaceLoaded('finance')
  })
  beforeEach(() => {
    vi.mocked(fetchWithAuth).mockReset()
    vi.mocked(fetchWithAuth).mockResolvedValue({ ok: true, json: async () => settings } as Response)
  })

  it('keeps the fee of the payment reminder (level 0) disabled', () => {
    renderForm()
    expect(fee(0).disabled).toBe(true)
    expect(screen.getByText(t('reminderFree'))).toBeTruthy()
  })

  it('opens a consumer fee only after the AGB notice was confirmed, and saves it', async () => {
    renderForm()
    expect(screen.getByText(t('agbNotice'))).toBeTruthy()
    expect(fee(1).disabled).toBe(true)

    fireEvent.click(screen.getByRole('checkbox', { name: t('agbConfirm') }))
    fireEvent.change(fee(1), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: t('save') }))

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(savedBody().levels[1]).toMatchObject({ fee_amount_private: 5, consumer_fee_agb_confirmed: true })
  })

  it('sends no consumer fee once the confirmation is withdrawn', async () => {
    renderForm()
    const confirm = screen.getByRole('checkbox', { name: t('agbConfirm') })
    fireEvent.click(confirm)
    fireEvent.change(fee(1), { target: { value: '5' } })
    fireEvent.click(confirm)
    fireEvent.click(screen.getByRole('button', { name: t('save') }))

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(savedBody().levels[1]).toMatchObject({ fee_amount_private: 0, consumer_fee_agb_confirmed: false })
  })

  it('names the level and the rule when the days do not rise, and saves nothing', () => {
    renderForm()
    const days = within(screen.getByTestId('dunning-level-0')).getByLabelText(t('daysAfterDue'), { exact: false })
    fireEvent.change(days, { target: { value: '40' } })

    const save = screen.getByRole('button', { name: t('save') }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe(
      i18n.t('finance:dunning.settings.daysOrder', { level: 1 }),
    )
    fireEvent.click(save)
    expect(fetchWithAuth).not.toHaveBeenCalled()

    fireEvent.change(days, { target: { value: '7' } })
    expect(save.disabled).toBe(false)
  })

  it('offers companies only the one-time flat fee, and no interest or VAT fields', async () => {
    renderForm()
    expect(screen.getByRole('checkbox', { name: t('b2bFlatFee') })).toBeTruthy()
    const labels = Array.from(document.querySelectorAll('label')).map((label) => label.textContent ?? '')
    expect(labels.filter((text) => /zins|\bust\b|mwst|interest|\bvat\b/i.test(text))).toEqual([])
    expect(labels.filter((text) => /Unternehmen|40 €/.test(text))).toEqual([t('b2bFlatFee')])

    fireEvent.click(screen.getByRole('checkbox', { name: t('b2bFlatFee') }))
    fireEvent.click(screen.getByRole('button', { name: t('save') }))
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(savedBody()).toMatchObject({ b2b_flat_fee_enabled: true })
    expect(savedBody().levels.every((entry: { fee_amount_company: unknown }) => entry.fee_amount_company === null)).toBe(true)
  })

  it('says why saving is disabled while a number cannot be read', () => {
    renderForm()
    fireEvent.change(within(screen.getByTestId('dunning-level-1')).getByLabelText(t('daysAfterDue')), {
      target: { value: 'x' },
    })
    expect(screen.getByTestId('disabled-reason').textContent).toBe(t('invalid'))
  })
})
