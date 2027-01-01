import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import type { WorkshopHoliday } from '@/api/workshop'
import { viennaToday } from '@/lib/remaining-days'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('@/components/settings/workshop-hours-settings-panel')

import deCommon from '../../../../../locales/de/common.json'
import deSettings from '../../../../../locales/de/settings.json'
import { WorkshopHoursSettingsPanel } from './workshop-hours-settings-panel'

const { mocks, defaultSettings, sampleHoliday } = vi.hoisted(() => {
  const defaultSettings = {
    timezone: 'Europe/Vienna',
    slotMinutes: 30 as const,
    holidayCountryIso: 'AT',
    holidaySubdivisionCode: null,
    openingHours: [
      { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 3, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 4, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
      { weekday: 6, isClosed: false, openTime: '08:00', closeTime: '12:00' },
      { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
    ],
  }

  const sampleHoliday = {
    id: 'holiday-1',
    name: 'Betriebsurlaub',
    observedOn: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    repeatsAnnually: false,
    isClosed: true,
    openTime: null,
    closeTime: null,
    source: 'MANUAL' as WorkshopHoliday['source'],
  }

  const mocks = {
    role: 'ADMIN' as FixtureRole,
    settings: defaultSettings,
    holidays: [] as (typeof sampleHoliday)[],
    isSettingsError: false,
    refetchSettings: vi.fn(),
    updateSettingsMutateAsync: vi.fn(),
    deleteHolidayMutateAsync: vi.fn(),
    importHolidaysMutateAsync: vi.fn(),
    createHolidayMutateAsync: vi.fn(),
    updateHolidayMutateAsync: vi.fn(),
    previewImpactMutateAsync: vi.fn(),
  }

  return { mocks, defaultSettings, sampleHoliday }
})

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('@/components/settings/workshop-copy-from-site', () => ({
  WorkshopCopyFromSite: ({ kind }: { kind: string }) => <button type='button'>{`copy-from-site-${kind}`}</button>,
}))

vi.mock('@/access/use-access', () => ({
  useAccess: () => accessForRole(mocks.role),
}))

vi.mock('@/api/client', () => ({
  fetchWithAuth: async (_url: string, init: { body: string }) => {
    const data: unknown = await mocks.previewImpactMutateAsync(JSON.parse(init.body))
    return { ok: true, json: () => Promise.resolve(data) }
  },
}))

vi.mock('@/api/workshop', () => ({
  useWorkshopSettings: () => ({
    data: mocks.settings,
    isLoading: false,
    isError: mocks.isSettingsError,
    refetch: mocks.refetchSettings,
  }),
  useWorkshopHolidays: () => ({
    data: { data: mocks.holidays },
    isLoading: false,
  }),
  useUpdateWorkshopSettings: () => ({
    mutateAsync: mocks.updateSettingsMutateAsync,
    isPending: false,
  }),
  useDeleteWorkshopHoliday: () => ({
    mutateAsync: mocks.deleteHolidayMutateAsync,
    isPending: false,
  }),
  useImportWorkshopHolidays: () => ({
    mutateAsync: mocks.importHolidaysMutateAsync,
    isPending: false,
  }),
  useCreateWorkshopHoliday: () => ({
    mutateAsync: mocks.createHolidayMutateAsync,
    isPending: false,
  }),
  useUpdateWorkshopHoliday: () => ({
    mutateAsync: mocks.updateHolidayMutateAsync,
    isPending: false,
  }),
}))

function renderTab() {
  return render(
    <MemoryRouter>
      <WorkshopHoursSettingsPanel />
    </MemoryRouter>,
  )
}

describe('WorkshopHoursSettingsPanel', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    mocks.role = 'ADMIN'
    mocks.settings = defaultSettings
    mocks.holidays = []
    mocks.isSettingsError = false
    mocks.refetchSettings.mockReset()
    mocks.updateSettingsMutateAsync.mockReset()
    mocks.deleteHolidayMutateAsync.mockReset()
    mocks.importHolidaysMutateAsync.mockReset()
    mocks.createHolidayMutateAsync.mockReset()
    mocks.updateHolidayMutateAsync.mockReset()
    mocks.previewImpactMutateAsync.mockReset()
    vi.mocked(toast.error).mockClear()
    mocks.previewImpactMutateAsync.mockResolvedValue({ total: 0, conflicts: [] })
    mocks.updateSettingsMutateAsync.mockResolvedValue({ ...defaultSettings, leaveRecalc: { recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 } })
    mocks.importHolidaysMutateAsync.mockResolvedValue({
      imported: 2,
      removed: 0,
      skipped: 0,
      yearFrom: 2026,
      yearTo: 2027,
      recalculatedLeaves: 0,
      refundedMinutes: 0,
      skippedLeaves: 0,
    })
    mocks.createHolidayMutateAsync.mockResolvedValue({ ...sampleHoliday, leaveRecalc: { recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 } })
    mocks.deleteHolidayMutateAsync.mockResolvedValue({
      recalculatedLeaves: 0,
      refundedMinutes: 0,
      skippedLeaves: 0,
    })
  })

  it('renders hours form and holiday actions for admins', () => {
    renderTab()

    expect(screen.getByText(deSettings.workshopHours.title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.workshopHours.saveHours })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.workshopHours.holidays.createButton })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSettings.workshopHours.holidays.import })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: deSettings.workshopHours.timezone })).toHaveTextContent(
      deSettings.workshopHours.timezoneOptions.vienna,
    )
    expect(screen.getByRole('button', { name: 'copy-from-site-hours' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'copy-from-site-holidays' })).toBeInTheDocument()
  })

  it.each([
    [3, 1020, '3 Urlaubsbuchungen neu berechnet, 17 Std. zurückgebucht'],
    [1, 90, '1 Urlaubsbuchung neu berechnet, 1,5 Std. zurückgebucht'],
    [2, -510, '2 Urlaubsbuchungen neu berechnet'],
  ])(
    'announces %i re-charged leave bookings after the holiday import (%i min)',
    async (recalculatedLeaves, refundedMinutes, message) => {
      mocks.importHolidaysMutateAsync.mockResolvedValue({
        imported: 26,
        skipped: 0,
        yearFrom: 2026,
        yearTo: 2027,
        recalculatedLeaves,
        refundedMinutes,
        skippedLeaves: 0,
      })
      renderTab()

      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.import }))

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith(message)
      })
    },
  )

  it('announces re-charged leave after the saved toast, so the count is in front', async () => {
    vi.mocked(toast.success).mockClear()
    mocks.updateSettingsMutateAsync.mockResolvedValue({
      ...defaultSettings,
      leaveRecalc: { recalculatedLeaves: 1, refundedMinutes: 0, skippedLeaves: 0 },
    })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2))
    expect(vi.mocked(toast.success).mock.calls.map(([message]) => message)).toEqual([
      deSettings.workshopHours.toast.saved,
      '1 Urlaubsbuchung neu berechnet',
    ])
  })

  it('saves the default bring time and the limit', async () => {
    mocks.updateSettingsMutateAsync.mockResolvedValue({ ...defaultSettings, leaveRecalc: { recalculated: 0 } })
    renderTab()
    const limit = screen.getByLabelText(deSettings.workshopHours.bringLimit)
    fireEvent.change(limit, { target: { value: '2' } })
    const time = screen.getByLabelText(deSettings.workshopHours.bringTimeDefault)
    fireEvent.change(time, { target: { value: '07:30' } })
    fireEvent.blur(time)
    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))
    await waitFor(() =>
      expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ bringTimeDefault: '07:30', bringLimitPerQuarter: 2 }),
      ),
    )
  })

  it('saves timezone and weekday hours for admins', async () => {
    renderTab()

    fireEvent.keyDown(screen.getByRole('combobox', { name: deSettings.workshopHours.timezone }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: deSettings.workshopHours.timezoneOptions.berlin }))

    const wednesdayRow = document.getElementById('weekday-closed-3')?.closest('div.grid')
    const timeInputs = wednesdayRow?.querySelectorAll('input[placeholder="HH:MM"]')
    expect(timeInputs).toHaveLength(2)
    fireEvent.change(timeInputs![0], { target: { value: '0800' } })
    fireEvent.change(timeInputs![1], { target: { value: '1600' } })

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))

    await waitFor(() => {
      expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          timezone: 'Europe/Berlin',
          openingHours: expect.arrayContaining([
            expect.objectContaining({
              weekday: 3,
              openTime: '08:00',
              closeTime: '16:00',
            }),
          ]),
        }),
      )
    })
  })

  it('saves a break for a weekday', async () => {
    renderTab()

    fireEvent.click(
      screen.getByRole('button', { name: 'Pause hinzufügen Mittwoch' }),
    )
    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))

    await waitFor(() => {
      expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          openingHours: expect.arrayContaining([
            expect.objectContaining({ weekday: 3, breakStart: '12:00', breakEnd: '12:30' }),
            expect.objectContaining({ weekday: 4, breakStart: null, breakEnd: null }),
          ]),
        }),
      )
    })
  })

  it('applies Monday hours and break to Monday to Friday', async () => {
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: 'Pause hinzufügen Montag' }))
    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.copyToWeekdays }))
    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))

    await waitFor(() => {
      const payload = mocks.updateSettingsMutateAsync.mock.calls[0][0] as {
        openingHours: { weekday: number; breakStart: string | null }[]
      }
      const withBreak = payload.openingHours.filter((hour) => hour.breakStart === '12:00').map((hour) => hour.weekday)
      expect(withBreak).toEqual([1, 2, 3, 4, 5])
    })
  })

  it('rejects a break outside the opening hours', async () => {
    mocks.settings = {
      ...defaultSettings,
      openingHours: defaultSettings.openingHours.map((hour) =>
        hour.weekday === 1 ? { ...hour, breakStart: '18:00', breakEnd: '18:30' } : hour,
      ),
    } as typeof defaultSettings
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        'Die Pause am Montag muss innerhalb der Öffnungszeit liegen',
      )
    })
    expect(mocks.updateSettingsMutateAsync).not.toHaveBeenCalled()
  })

  it('hides write controls and disables fields for SALES', () => {
    mocks.role = 'SALES'
    renderTab()

    expect(screen.queryByRole('button', { name: deSettings.workshopHours.saveHours })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deSettings.workshopHours.holidays.createButton })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deSettings.workshopHours.holidays.import })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /copy-from-site/ })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: deSettings.workshopHours.timezone })).toBeDisabled()
  })

  it('creates an annual holiday from the dialog', async () => {
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.createButton }))

    fireEvent.change(screen.getByLabelText(deSettings.workshopHours.holidayDialog.name), {
      target: { value: 'Company day' },
    })
    fireEvent.change(screen.getByLabelText(deSettings.workshopHours.holidayDialog.date), {
      target: { value: '2026-08-15' },
    })
    fireEvent.click(screen.getByLabelText(deSettings.workshopHours.holidayDialog.repeatsAnnually))

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidayDialog.create }))

    await waitFor(() => {
      expect(mocks.createHolidayMutateAsync).toHaveBeenCalledWith({
        name: 'Company day',
        observedOn: '2026-08-15',
        repeatsAnnually: true,
        isClosed: true,
      })
    })
  })

  it('starts with upcoming holidays and shows past ones via the toggle', () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
    mocks.holidays = [
      { ...sampleHoliday, id: 'past', name: 'Vergangener Tag', observedOn: day(-60) },
      { ...sampleHoliday, id: 'next', name: 'Naechster Tag', observedOn: day(30) },
    ]
    renderTab()

    expect(screen.getByText('Naechster Tag')).toBeInTheDocument()
    expect(screen.queryByText('Vergangener Tag')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText(deSettings.workshopHours.holidays.showPast))
    expect(screen.getByText('Vergangener Tag')).toBeInTheDocument()
    expect(screen.getByText('Naechster Tag')).toBeInTheDocument()
  })

  it('shows no holiday rows when all holidays are past', () => {
    const past = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10)
    mocks.holidays = [{ ...sampleHoliday, name: 'Vergangener Tag', observedOn: past }]
    renderTab()

    expect(screen.queryByText('Vergangener Tag')).not.toBeInTheDocument()
  })

  it('deletes a holiday from the row context menu', async () => {
    mocks.holidays = [sampleHoliday]
    renderTab()

    fireEvent.contextMenu(screen.getByText('Betriebsurlaub'))
    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.delete }))

    await waitFor(() => {
      expect(mocks.deleteHolidayMutateAsync).toHaveBeenCalledWith('holiday-1')
    })
  })

  it('imports public holidays for admins', async () => {
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.import }))

    await waitFor(() => {
      expect(mocks.importHolidaysMutateAsync).toHaveBeenCalledWith({})
    })
  })

  it('announces added, removed and skipped holidays after the import (AUT-3436)', async () => {
    mocks.importHolidaysMutateAsync.mockResolvedValue({ imported: 3, removed: 2, skipped: 1, recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 })
    renderTab()

    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.import }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('3 neu, 2 entfernt, 1 übersprungen'))
  })

  it('blocks the import until a changed country is saved (AUT-3436)', async () => {
    renderTab()
    const button = () => screen.getByRole('button', { name: deSettings.workshopHours.holidays.import })
    expect(button()).toBeEnabled()

    fireEvent.keyDown(screen.getByRole('combobox', { name: deSettings.workshopHours.holidayCountry }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: 'Deutschland' }))

    expect(button()).toBeDisabled()
    expect(button()).toHaveAccessibleDescription(deSettings.workshopHours.holidays.importNeedsSave)
    fireEvent.click(button())
    expect(mocks.importHolidaysMutateAsync).not.toHaveBeenCalled()
  })

  it('shows translated sources and the covered-until hint (AUT-2157)', () => {
    const nextYear = Number(viennaToday().slice(0, 4)) + 1
    mocks.holidays = [
      sampleHoliday,
      { ...sampleHoliday, id: 'h2', name: 'Neujahr', observedOn: `${nextYear}-01-01`, source: 'IMPORTED' },
    ]
    renderTab()

    expect(screen.getByText('Importiert (AT)')).toBeInTheDocument()
    expect(screen.getByText(deSettings.workshopHours.holidays.sourceManual)).toBeInTheDocument()
    expect(screen.queryByText('IMPORTED')).not.toBeInTheDocument()
    expect(screen.queryByText('MANUAL')).not.toBeInTheDocument()
    expect(screen.getByTestId('holidays-covered-until')).toHaveTextContent(`31.12.${nextYear}`)
  })

  it.each([
    ['AT', 'Importiert (AT)'],
    ['DE', 'Importiert (DE)'],
  ])('labels imported holidays with the configured country %s', (country, label) => {
    mocks.settings = { ...defaultSettings, holidayCountryIso: country }
    mocks.holidays = [{ ...sampleHoliday, source: 'IMPORTED' }]
    renderTab()

    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('offers the import in the empty state (AUT-2157)', async () => {
    mocks.holidays = []
    renderTab()

    expect(screen.getByText(deSettings.workshopHours.holidays.empty)).toBeInTheDocument()
    expect(screen.queryByTestId('holidays-covered-until')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.import }))
    await waitFor(() => {
      expect(mocks.importHolidaysMutateAsync).toHaveBeenCalledWith({})
    })
  })

  it('says no upcoming holidays and offers a single import when only past ones remain', () => {
    mocks.holidays = [{ ...sampleHoliday, observedOn: '2020-01-01', source: 'IMPORTED' }]
    renderTab()

    expect(screen.queryByText(deSettings.workshopHours.holidays.empty)).not.toBeInTheDocument()
    expect(screen.getByText(deSettings.workshopHours.holidays.noUpcoming)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: deSettings.workshopHours.holidays.import })).toHaveLength(1)
  })

  it('offers retry that refetches when the settings load fails', () => {
    mocks.isSettingsError = true
    renderTab()

    expect(screen.getByText(deSettings.workshopHours.loadFailed)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.retry }))

    expect(mocks.refetchSettings).toHaveBeenCalledTimes(1)
  })

  /** A one-off holiday in the past asks for confirmation first, so these tests use a day ahead of the test clock. */
  const FUTURE_DAY = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)

  describe('calendar impact check (AUT-2137)', () => {
    const conflict = {
      orderId: 'order-10',
      orderNumber: 'WO-2026-0010',
      customerName: 'Muster GmbH',
      scheduledStartAt: '2026-12-12T09:00:00.000Z',
      scheduledEndAt: '2026-12-12T10:30:00.000Z',
      reason: 'CLOSED' as const,
    }

    function closeSaturdayAndSave() {
      renderTab()
      fireEvent.click(document.getElementById('weekday-closed-6') as HTMLElement)
      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.saveHours }))
    }

    it('lists affected appointments before saving closed hours and saves only after confirmation', async () => {
      mocks.previewImpactMutateAsync.mockResolvedValue({ total: 1, conflicts: [conflict] })
      closeSaturdayAndSave()

      const dialog = await screen.findByTestId('calendar-impact-dialog')
      expect(dialog).toHaveTextContent('WO-2026-0010')
      expect(dialog).toHaveTextContent('Muster GmbH')
      expect(dialog).toHaveTextContent(deSettings.workshopHours.impact.reason.CLOSED)
      expect(screen.getByRole('link', { name: deSettings.workshopHours.impact.openPlanner })).toHaveAttribute(
        'href',
        '/workshop/planner?date=2026-12-12',
      )
      expect(mocks.updateSettingsMutateAsync).not.toHaveBeenCalled()
      expect(mocks.previewImpactMutateAsync).toHaveBeenCalledWith({
        openingHours: expect.arrayContaining([expect.objectContaining({ weekday: 6, isClosed: true })]),
      })

      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.impact.saveAnyway }))
      await waitFor(() => {
        expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledTimes(1)
      })
    })

    it('does not save when the dialog is cancelled', async () => {
      mocks.previewImpactMutateAsync.mockResolvedValue({ total: 1, conflicts: [conflict] })
      closeSaturdayAndSave()

      fireEvent.click(await screen.findByRole('button', { name: deSettings.workshopHours.impact.cancel }))
      await waitFor(() => {
        expect(screen.queryByTestId('calendar-impact-dialog')).not.toBeInTheDocument()
      })
      expect(mocks.updateSettingsMutateAsync).not.toHaveBeenCalled()
    })

    it('saves right away when no appointment is affected (empty state)', async () => {
      closeSaturdayAndSave()

      await waitFor(() => {
        expect(mocks.updateSettingsMutateAsync).toHaveBeenCalledTimes(1)
      })
      expect(screen.queryByTestId('calendar-impact-dialog')).not.toBeInTheDocument()
    })

    it('does not save when the impact check fails (error state)', async () => {
      mocks.previewImpactMutateAsync.mockRejectedValue(new Error('boom'))
      closeSaturdayAndSave()

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledTimes(1)
      })
      expect(mocks.previewImpactMutateAsync).toHaveBeenCalledTimes(1)
      expect(mocks.previewImpactMutateAsync).toHaveBeenCalledWith({
        openingHours: expect.arrayContaining([expect.objectContaining({ weekday: 6, isClosed: true })]),
      })
      expect(toast.error).toHaveBeenCalledWith(deSettings.workshopHours.impact.checkFailed)
      expect(mocks.updateSettingsMutateAsync).not.toHaveBeenCalled()
    })

    it('checks a new holiday and saves it after confirmation', async () => {
      mocks.previewImpactMutateAsync.mockResolvedValue({
        total: 1,
        conflicts: [{ ...conflict, orderId: 'order-1', orderNumber: 'WO-2026-0001' }],
      })
      renderTab()
      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidays.createButton }))
      fireEvent.change(screen.getByLabelText(deSettings.workshopHours.holidayDialog.name), {
        target: { value: 'Betriebsversammlung' },
      })
      fireEvent.change(screen.getByLabelText(deSettings.workshopHours.holidayDialog.date), {
        target: { value: FUTURE_DAY },
      })
      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidayDialog.create }))

      expect(await screen.findByTestId('calendar-impact-dialog')).toHaveTextContent('WO-2026-0001')
      expect(mocks.createHolidayMutateAsync).not.toHaveBeenCalled()
      expect(mocks.previewImpactMutateAsync).toHaveBeenCalledWith({
        holiday: {
          holidayId: undefined,
          observedOn: FUTURE_DAY,
          repeatsAnnually: false,
          isClosed: true,
          openTime: undefined,
          closeTime: undefined,
        },
      })

      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.impact.saveAnyway }))
      await waitFor(() => {
        expect(mocks.createHolidayMutateAsync).toHaveBeenCalledTimes(1)
      })
    })

    it('checks an edited holiday with its id and saves it only after confirmation', async () => {
      mocks.holidays = [sampleHoliday]
      mocks.updateHolidayMutateAsync.mockResolvedValue({ ...sampleHoliday, leaveRecalc: { recalculatedLeaves: 0, refundedMinutes: 0, skippedLeaves: 0 } })
      mocks.previewImpactMutateAsync.mockResolvedValue({ total: 1, conflicts: [conflict] })
      renderTab()

      fireEvent.click(screen.getByText('Betriebsurlaub'))
      fireEvent.change(screen.getByLabelText(deSettings.workshopHours.holidayDialog.date), {
        target: { value: FUTURE_DAY },
      })
      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.holidayDialog.save }))

      expect(await screen.findByTestId('calendar-impact-dialog')).toHaveTextContent('WO-2026-0010')
      expect(mocks.previewImpactMutateAsync).toHaveBeenCalledWith({
        holiday: {
          holidayId: 'holiday-1',
          observedOn: FUTURE_DAY,
          repeatsAnnually: false,
          isClosed: true,
          openTime: undefined,
          closeTime: undefined,
        },
      })
      expect(mocks.updateHolidayMutateAsync).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: deSettings.workshopHours.impact.saveAnyway }))
      await waitFor(() => {
        expect(mocks.updateHolidayMutateAsync).toHaveBeenCalledTimes(1)
      })
      expect(mocks.updateHolidayMutateAsync).toHaveBeenCalledWith({
        id: 'holiday-1',
        payload: expect.objectContaining({ observedOn: FUTURE_DAY }),
      })
    })
  })
})
