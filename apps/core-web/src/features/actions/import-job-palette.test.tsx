import { cleanup, renderHook } from '@testing-library/react'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { FixtureRole } from '@/access/role-permissions'
import { accessForRole } from '@/access/test-access'
import { useDataImportHistory } from '@/components/settings/data-import/use-data-import-history'
import { ENTITY_ACTION_IDS } from './entity-action'
import { useCurrentRecordActions } from './use-current-record-actions'

const mocks = vi.hoisted(() => ({
  access: undefined as unknown,
  jobs: {
    data: {
      data: [
        {
          id: 'job-1',
          status: 'APPLIED',
          totals: { error: 0 },
          cancellable: false,
          is_current_snapshot: true,
        },
      ],
      meta: { total: 1 },
    },
    refetch: () => undefined,
  },
}))

vi.mock('react-i18next', async (importOriginal) => {
  const t = (key: string) => key
  const i18n = { language: 'de' }
  return { ...(await importOriginal<typeof import('react-i18next')>()), useTranslation: () => ({ t, i18n }) }
})
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useNavigate: () => () => undefined,
}))
vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => mocks.access }))
vi.mock('@/api/imports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/imports')>()),
  useImportJobs: () => mocks.jobs,
  useCancelImportJob: () => ({ mutate: () => undefined }),
}))

const openJob = () => undefined

function paletteFor(role: FixtureRole) {
  mocks.access = accessForRole(role)
  const history = renderHook(() => useDataImportHistory(openJob))
  const palette = renderHook(() => useCurrentRecordActions({ entity: 'import_job', id: 'job-1' }))
  return { history, palette }
}

describe('import history actions in Cmd+K', () => {
  afterEach(cleanup)

  it.each(['OWNER', 'ADMIN'] as const)('offers restoring the previous snapshot to %s and opens the confirmation', (role) => {
    const { history, palette } = paletteFor(role)
    const restore = palette.result.current.find((item) => item.id === ENTITY_ACTION_IDS.importJobRestorePrevious)
    act(() => restore?.onSelect())
    expect(history.result.current.restoreJobId).toBe('job-1')
  })

  it.each(['ACCOUNTING', 'SALES', 'TECH'] as const)('offers nothing to %s', (role) => {
    expect(paletteFor(role).palette.result.current).toEqual([])
  })
})
