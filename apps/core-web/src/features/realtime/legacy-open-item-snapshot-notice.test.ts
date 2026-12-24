import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { legacyOpenItemKeys } from '@/api/useLegacyOpenItems'
import { formatDateShort } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { getQueryKeysToInvalidateForEntity } from './dashboard-entity-map'
import { announceLegacyOpenItemSnapshot } from './legacy-open-item-snapshot-notice'
import type { EntityUpdatedPayload } from './types'

vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))

const AS_OF = '2026-12-18'
const EVENT: EntityUpdatedPayload = {
  type: 'LEGACY_OPEN_ITEM_SNAPSHOT',
  action: 'UPDATED',
  entityId: 'run-1',
  asOf: AS_OF,
  timestamp: '2026-12-18T10:00:00.000Z',
}

const stops: (() => void)[] = []

/** A list or badge on screen. */
async function show(client: QueryClient, queryKey: readonly unknown[], queryFn: () => Promise<unknown>) {
  const observer = new QueryObserver(client, { queryKey, queryFn, retry: false })
  stops.push(observer.subscribe(() => undefined))
  await vi.waitFor(() => expect(client.getQueryState(queryKey)?.status).toBe('success'))
}

describe('new legacy open items snapshot (AUT-2985)', () => {
  beforeEach(() => vi.mocked(toast.info).mockClear())
  afterEach(() => stops.splice(0).forEach((stop) => stop()))

  it('reloads the list and every customer badge', () => {
    expect(getQueryKeysToInvalidateForEntity(EVENT)).toEqual([legacyOpenItemKeys.all])
  })

  it('names the new balance day once the list and the badge on screen are reloaded', async () => {
    const client = new QueryClient()
    const list = vi.fn(async () => 'list')
    const badge = vi.fn(async () => 'badge')
    await show(client, legacyOpenItemKeys.list({}, 1), list)
    await show(client, legacyOpenItemKeys.summary('c1'), badge)

    await announceLegacyOpenItemSnapshot(client, EVENT)

    expect(list).toHaveBeenCalledTimes(2)
    expect(badge).toHaveBeenCalledTimes(2)
    expect(toast.info).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledWith(
      i18n.t('finance:legacyOpenItems.snapshotLoaded', { date: formatDateShort(AS_OF) }),
      { id: 'legacy-open-items-snapshot' },
    )
  })

  it('stays silent when no open items are on screen', async () => {
    await announceLegacyOpenItemSnapshot(new QueryClient(), EVENT)
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('does not claim the new state when the reload failed', async () => {
    const client = new QueryClient()
    const list = vi.fn<() => Promise<string>>().mockResolvedValueOnce('old').mockRejectedValue(new Error('offline'))
    await show(client, legacyOpenItemKeys.list({}, 1), list)

    await announceLegacyOpenItemSnapshot(client, EVENT)

    expect(toast.info).not.toHaveBeenCalled()
  })

  it('ignores events of other types', async () => {
    const client = new QueryClient()
    const list = vi.fn(async () => 'list')
    await show(client, legacyOpenItemKeys.list({}, 1), list)

    await announceLegacyOpenItemSnapshot(client, { ...EVENT, type: 'INVOICE' })

    expect(list).toHaveBeenCalledTimes(1)
    expect(toast.info).not.toHaveBeenCalled()
  })
})
