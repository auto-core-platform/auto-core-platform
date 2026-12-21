import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import deHr from '../../../../../locales/de/hr.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { WorkScheduleEditor } from './WorkScheduleEditor'

registerGermanUiForTests()

const monday = deHr.workSchedule.weekdays['1']
const mondayBreakAria = deHr.workSchedule.breakAria.replace('{{day}}', monday)

vi.mock('@/api/sites', () => ({
  useMySites: () => ({ data: [
    { id: 'site-1', name: 'Main site' },
    { id: 'site-2', name: 'Second site' },
  ] }),
}))

const apiMocks = vi.hoisted(() => ({
  useEmployeeWorkSchedule: vi.fn(),
  useCreateWorkSchedule: vi.fn(),
  useUpdateWorkSchedule: vi.fn(),
  useWorkScheduleLeavePreview: vi.fn(),
  useDeleteWorkSchedule: vi.fn(),
}))

vi.mock('@/api/hr', () => ({
  useEmployeeWorkSchedule: apiMocks.useEmployeeWorkSchedule,
  useCreateWorkSchedule: apiMocks.useCreateWorkSchedule,
  useUpdateWorkSchedule: apiMocks.useUpdateWorkSchedule,
  useWorkScheduleLeavePreview: apiMocks.useWorkScheduleLeavePreview,
  useDeleteWorkSchedule: apiMocks.useDeleteWorkSchedule,
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

const currentVersion = {
  id: 'schedule-1',
  effectiveFrom: '2024-03-01',
  siteId: 'site-1',
  createdAt: '2024-03-01T00:00:00.000Z',
  updatedAt: '2024-03-01T00:00:00.000Z',
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    id: `day-${weekday}`,
    weekday,
    isWorking: weekday <= 5,
    startTime: weekday <= 5 ? '07:30' : null,
    endTime: weekday <= 5 ? '17:00' : null,
    breakMinutes: 0,
  })),
}

const expectedDaysPayload = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isWorking: weekday <= 5,
  startTime: weekday <= 5 ? '07:30' : null,
  endTime: weekday <= 5 ? '17:00' : null,
  breakMinutes: 0,
}))

function setupEditor(_canEdit = true) {
  const updateSchedule = vi.fn().mockResolvedValue(currentVersion)
  const createSchedule = vi.fn().mockResolvedValue(currentVersion)

  apiMocks.useEmployeeWorkSchedule.mockReturnValue({
    data: { current: currentVersion, history: [] },
    isLoading: false,
    error: null,
  })
  apiMocks.useCreateWorkSchedule.mockReturnValue({
    mutateAsync: createSchedule,
    isPending: false,
  })
  apiMocks.useUpdateWorkSchedule.mockReturnValue({
    mutateAsync: updateSchedule,
    isPending: false,
  })

  apiMocks.useWorkScheduleLeavePreview.mockReturnValue({ data: undefined, isError: false })
  const deleteSchedule = vi.fn().mockResolvedValue(undefined)
  apiMocks.useDeleteWorkSchedule.mockReturnValue({ mutateAsync: deleteSchedule, isPending: false })

  return { updateSchedule, createSchedule, deleteSchedule }
}

const upcomingVersion = { ...currentVersion, id: 'schedule-future', effectiveFrom: '2062-01-01' }

function setupWithUpcoming() {
  const mocks = setupEditor(true)
  apiMocks.useEmployeeWorkSchedule.mockReturnValue({
    data: { current: currentVersion, history: [currentVersion, upcomingVersion] },
    isLoading: false,
    error: null,
  })
  return mocks
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('WorkScheduleEditor', () => {
  it('shows read-only schedule rows for viewers without edit access', () => {
    setupEditor(false)

    render(<WorkScheduleEditor employeeId='employee-1' canEdit={false} />)

    expect(screen.getByTestId('work-schedule-editor')).toBeInTheDocument()
    expect(screen.getByText(monday)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.workSchedule.saveCorrection })).not.toBeInTheDocument()
  })

  // Regression: the schedule grid was a hand-built raw <table>.
  it('WHEN the work schedule renders THEN no raw table remains and all seven days are still shown', () => {
    setupEditor(true)

    const { container } = render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    const region = screen.getByRole('region', { name: 'Scrollbare Tabelle' })
    expect(container.querySelectorAll('table')).toHaveLength(1)
    expect(region.contains(container.querySelector('table'))).toBe(true)
    expect(within(region).getAllByRole('row')).toHaveLength(8)
    expect(within(region).getByText(monday)).toBeInTheDocument()
  })

  it.each([
    { name: 'a working day exceeds 6 h net without a 30 min break THEN the break hint names the days', breakMinutes: 0, endTime: '17:00', hint: true },
    { name: 'every long day has a 30 min break THEN no break hint is shown', breakMinutes: 30, endTime: '17:00', hint: false },
    { name: 'presence is over 6 h but net work is 6 h or less THEN no break hint is shown', breakMinutes: 15, endTime: '13:45', hint: false },
  ])('WHEN $name', ({ breakMinutes, endTime, hint }) => {
    setupEditor(true)
    apiMocks.useEmployeeWorkSchedule.mockReturnValue({
      data: {
        current: {
          ...currentVersion,
          days: currentVersion.days.map((day) => ({
            ...day,
            startTime: day.weekday <= 5 ? '07:30' : null,
            endTime: day.weekday <= 5 ? endTime : null,
            breakMinutes,
          })),
        },
        history: [],
      },
      isLoading: false,
      error: null,
    })

    render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    if (!hint) {
      expect(screen.queryByTestId('schedule-break-hint')).not.toBeInTheDocument()
      return
    }
    const weekdays = deHr.workSchedule.weekdays as Record<string, string>
    expect(screen.getByTestId('schedule-break-hint')).toHaveTextContent(
      deHr.workSchedule.breakHint.replace('{{days}}', [1, 2, 3, 4, 5].map((d) => weekdays[String(d)]).join(', ')),
    )
  })

  it('patches the current schedule version on save correction', async () => {
    const { updateSchedule } = setupEditor(true)

    render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.saveCorrection }))

    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith({
        scheduleId: 'schedule-1',
        data: { days: expectedDaysPayload, siteId: 'site-1' },
      })
    })
  })

  it('posts a new schedule version with a user-entered effective date', async () => {
    const { createSchedule } = setupEditor(true)

    render(
      <WorkScheduleEditor
        employeeId='employee-1'
        canEdit
        defaultEffectiveFrom='2024-03-01'
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
    const effectiveInput = screen.getByLabelText(deHr.workSchedule.effectiveFrom)
    expect(effectiveInput).toHaveValue('')
    fireEvent.change(effectiveInput, { target: { value: '2026-09-01' } })
    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledWith({
        siteId: 'site-1',
        effectiveFrom: '2026-09-01',
        days: expectedDaysPayload,
      })
    })
  })

  it('WHEN the new version has date, site and a valid week THEN the leave preview is requested with that payload', () => {
    setupEditor(true)

    render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
    expect(apiMocks.useWorkScheduleLeavePreview).toHaveBeenLastCalledWith('employee-1', null, undefined)
    fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), {
      target: { value: '2026-09-01' },
    })
    expect(apiMocks.useWorkScheduleLeavePreview).toHaveBeenLastCalledWith('employee-1', {
      siteId: 'site-1',
      effectiveFrom: '2026-09-01',
      days: expectedDaysPayload,
    }, undefined)
  })

  it('posts a new schedule version with its selected site assignment', async () => {
    const { createSchedule } = setupEditor(true)

    render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
    fireEvent.change(screen.getByLabelText(deHr.workSchedule.newVersionSiteAria), {
      target: { value: 'site-2' },
    })
    fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), {
      target: { value: '2026-09-01' },
    })
    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledWith({
        siteId: 'site-2',
        effectiveFrom: '2026-09-01',
        days: expectedDaysPayload,
      })
    })
  })

  it('does not reuse hire date when creating a new version after the seed schedule', async () => {
    const { createSchedule } = setupEditor(true)

    render(
      <WorkScheduleEditor
        employeeId='employee-1'
        canEdit
        defaultEffectiveFrom='2024-03-01'
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
    fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), {
      target: { value: '2026-09-01' },
    })
    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({ effectiveFrom: '2026-09-01' }),
      )
    })
    expect(createSchedule).not.toHaveBeenCalledWith(
      expect.objectContaining({ effectiveFrom: '2024-03-01' }),
    )
  })

  it('requires an effective date before creating the first schedule version', async () => {
    setupEditor(true)
    apiMocks.useEmployeeWorkSchedule.mockReturnValue({
      data: { current: null, history: [] },
      isLoading: false,
      error: null,
    })

    render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

    expect(toast.error).toHaveBeenCalledWith(deHr.workSchedule.toast.effectiveDateRequired)
  })

  it('preserves unsaved day edits when the schedule query refetches the same version', () => {
    setupEditor(true)

    const { rerender } = render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    fireEvent.change(screen.getByLabelText(mondayBreakAria), { target: { value: '30' } })
    expect(screen.getByLabelText(mondayBreakAria)).toHaveValue(30)

    const refetchedVersion = {
      ...currentVersion,
      updatedAt: '2024-03-02T12:00:00.000Z',
    }
    apiMocks.useEmployeeWorkSchedule.mockReturnValue({
      data: { current: refetchedVersion, history: [] },
      isLoading: false,
      error: null,
    })

    rerender(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    expect(screen.getByLabelText(mondayBreakAria)).toHaveValue(30)
  })

  it('preserves a typed new-version effective date when the schedule query refetches', () => {
    setupEditor(true)

    const { rerender } = render(
      <WorkScheduleEditor
        employeeId='employee-1'
        canEdit
        defaultEffectiveFrom='2024-03-01'
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
    fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), {
      target: { value: '2026-09-01' },
    })

    const refetchedVersion = {
      ...currentVersion,
      updatedAt: '2024-03-02T12:00:00.000Z',
    }
    apiMocks.useEmployeeWorkSchedule.mockReturnValue({
      data: { current: refetchedVersion, history: [] },
      isLoading: false,
      error: null,
    })

    rerender(
      <WorkScheduleEditor
        employeeId='employee-1'
        canEdit
        defaultEffectiveFrom='2024-03-01'
      />,
    )

    expect(screen.getByLabelText(deHr.workSchedule.effectiveFrom)).toHaveValue('01.09.2026')
  })

  it('resets in-progress first-version edits when switching to another employee without a schedule', () => {
    setupEditor(true)
    apiMocks.useEmployeeWorkSchedule.mockReturnValue({
      data: { current: null, history: [] },
      isLoading: false,
      error: null,
    })

    const { rerender } = render(
      <WorkScheduleEditor
        employeeId='employee-1'
        canEdit
        defaultEffectiveFrom='2024-03-01'
      />,
    )

    fireEvent.change(screen.getByLabelText(mondayBreakAria), { target: { value: '45' } })
    expect(screen.getByLabelText(mondayBreakAria)).toHaveValue(45)

    rerender(
      <WorkScheduleEditor
        employeeId='employee-2'
        canEdit
        defaultEffectiveFrom='2025-01-01'
      />,
    )

    expect(screen.getByLabelText(mondayBreakAria)).toHaveValue(0)
    expect(screen.getByLabelText(deHr.workSchedule.effectiveFrom)).toHaveValue('01.01.2025')
  })

  it('creates the first schedule version with hire date prefilled', async () => {
    const { createSchedule } = setupEditor(true)
    apiMocks.useEmployeeWorkSchedule.mockReturnValue({
      data: { current: null, history: [] },
      isLoading: false,
      error: null,
    })

    render(
      <WorkScheduleEditor
        employeeId='employee-1'
        canEdit
        defaultEffectiveFrom='2024-03-01'
      />,
    )

    expect(screen.getByLabelText(deHr.workSchedule.effectiveFrom)).toHaveValue('01.03.2024')
    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledWith({
        siteId: 'site-1',
        effectiveFrom: '2024-03-01',
        days: expectedDaysPayload,
      })
    })
  })
  it('keeps the new version closed and shows only one save button at a time', async () => {
    setupEditor(true)
    const onDirtyChange = vi.fn()

    render(<WorkScheduleEditor employeeId='employee-1' canEdit onDirtyChange={onDirtyChange} />)

    expect(screen.queryByTestId('new-schedule-version')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.workSchedule.saveCorrection })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.workSchedule.createVersion })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))

    expect(screen.getByTestId('new-schedule-version')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deHr.workSchedule.createVersion })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deHr.workSchedule.saveCorrection })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.hideNewVersion }))
    expect(screen.getByRole('button', { name: deHr.workSchedule.saveCorrection })).toBeInTheDocument()
    expect(onDirtyChange).not.toHaveBeenCalledWith(true)
  })

  it('reports unsaved input of the correction form', async () => {
    setupEditor(true)
    const onDirtyChange = vi.fn()

    render(<WorkScheduleEditor employeeId='employee-1' canEdit onDirtyChange={onDirtyChange} />)
    fireEvent.change(screen.getByLabelText(mondayBreakAria), { target: { value: '45' } })

    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true))
  })

  it('AUT-2593: WHEN Monday ends before it starts THEN the end field is marked invalid with a text at the field', () => {
    setupEditor(true)
    render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

    const end = screen.getByLabelText(deHr.workSchedule.endAria.replace('{{day}}', monday))
    expect(end).not.toHaveAttribute('aria-invalid')
    fireEvent.change(screen.getByLabelText(deHr.workSchedule.startAria.replace('{{day}}', monday)), { target: { value: '18:00' } })
    fireEvent.change(end, { target: { value: '08:00' } })

    expect(end).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent(deHr.workSchedule.validation.endAfterStartField)
    expect(end).toHaveAttribute('aria-describedby', screen.getByRole('alert').id)
  })

  describe('AUT-3042 planned versions', () => {
    it('WHEN a version has not started THEN it offers edit and delete, and viewers get neither', () => {
      setupWithUpcoming()

      const { unmount } = render(<WorkScheduleEditor employeeId='employee-1' canEdit />)
      const list = screen.getByTestId('schedule-upcoming-versions')
      expect(within(list).getByRole('button', { name: /Version ab 01\.01\.2062 bearbeiten/ })).toBeInTheDocument()
      expect(within(list).getByRole('button', { name: /Version ab 01\.01\.2062 löschen/ })).toBeInTheDocument()
      expect(screen.queryByText(deHr.workSchedule.previousVersions)).not.toBeInTheDocument()
      unmount()

      render(<WorkScheduleEditor employeeId='employee-1' canEdit={false} />)
      const readOnly = screen.getByTestId('schedule-upcoming-versions')
      expect(within(readOnly).queryByRole('button')).not.toBeInTheDocument()
    })

    it('WHEN the typo version is deleted after confirming THEN the delete call names that version', async () => {
      const { deleteSchedule } = setupWithUpcoming()
      render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

      fireEvent.click(screen.getByRole('button', { name: /Version ab 01\.01\.2062 löschen/ }))
      const dialog = await screen.findByTestId('schedule-delete-dialog')
      expect(deleteSchedule).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: deHr.workSchedule.deleteVersion }))

      await waitFor(() => expect(deleteSchedule).toHaveBeenCalledWith('schedule-future'))
      expect(toast.success).toHaveBeenCalledWith(deHr.workSchedule.toast.deleted)
    })

    it('WHEN delete fails THEN the failure toast is shown', async () => {
      const { deleteSchedule } = setupWithUpcoming()
      deleteSchedule.mockRejectedValue(new Error('boom'))
      render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

      fireEvent.click(screen.getByRole('button', { name: /Version ab 01\.01\.2062 löschen/ }))
      const dialog = await screen.findByTestId('schedule-delete-dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: deHr.workSchedule.deleteVersion }))

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deHr.workSchedule.toast.deleteFailed))
    })

    it('WHEN a planned version is edited THEN its date is corrected through the update call', async () => {
      const { updateSchedule, createSchedule } = setupWithUpcoming()
      render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

      fireEvent.click(screen.getByRole('button', { name: /Version ab 01\.01\.2062 bearbeiten/ }))
      fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), { target: { value: '2027-02-01' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.saveVersion }))

      await waitFor(() => {
        expect(updateSchedule).toHaveBeenCalledWith({
          scheduleId: 'schedule-future',
          data: { effectiveFrom: '2027-02-01', siteId: 'site-1', days: expectedDaysPayload },
        })
      })
      expect(createSchedule).not.toHaveBeenCalled()
    })

    it('WHEN a new version starts over 12 months ahead THEN the dialog asks and saving waits for the answer', async () => {
      const { createSchedule } = setupEditor(true)
      const farDate = `${new Date().getFullYear() + 3}-01-01`
      render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

      fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
      fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), { target: { value: farDate } })
      fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

      const dialog = await screen.findByTestId('schedule-far-future-dialog')
      expect(createSchedule).not.toHaveBeenCalled()
      fireEvent.click(within(dialog).getByRole('button', { name: deHr.workSchedule.farFutureBack }))
      await waitFor(() => expect(screen.queryByTestId('schedule-far-future-dialog')).not.toBeInTheDocument())
      expect(createSchedule).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))
      const again = await screen.findByTestId('schedule-far-future-dialog')
      fireEvent.click(within(again).getByRole('button', { name: deHr.workSchedule.farFutureConfirm }))

      await waitFor(() => expect(createSchedule).toHaveBeenCalledWith(expect.objectContaining({ effectiveFrom: farDate })))
    })

    it('WHEN a new version starts within 12 months THEN no question is asked', async () => {
      const { createSchedule } = setupEditor(true)
      render(<WorkScheduleEditor employeeId='employee-1' canEdit />)

      fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.newVersion }))
      fireEvent.change(screen.getByLabelText(deHr.workSchedule.effectiveFrom), { target: { value: '2026-09-01' } })
      fireEvent.click(screen.getByRole('button', { name: deHr.workSchedule.createVersion }))

      await waitFor(() => expect(createSchedule).toHaveBeenCalledWith(expect.objectContaining({ effectiveFrom: '2026-09-01' })))
      expect(screen.queryByTestId('schedule-far-future-dialog')).not.toBeInTheDocument()
    })
  })
})
