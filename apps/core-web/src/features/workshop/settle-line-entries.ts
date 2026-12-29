import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { i18n } from '@/lib/i18n'
import { focusInvalidLineField, hasInvalidLineField } from './invalid-line-fields'

const POLL_MS = 60
const GIVE_UP_MS = 20_000
/** Pressing the button leaves the field before the click arrives, so its save may even have failed by then. */
const CLICK_MS = 1_000

/** What the page of an open order knows about lines that are not on it yet. */
interface LineEntryPage {
  queryClient: QueryClient
  hasScans: () => boolean
  isSearching: () => boolean
  /** Leads to a position or scan that waits for the user and says so; false when there is none. */
  showOpen: (includeSearching: boolean) => boolean
}

const pages = new Map<string, LineEntryPage>()

/** The order page reports itself while it is on screen. Returns the release. */
export function registerLineEntryPage(orderId: string, page: LineEntryPage): () => void {
  pages.set(orderId, page)
  return () => {
    if (pages.get(orderId) === page) pages.delete(orderId)
  }
}

export const isLineEntryPageOpen = (orderId: string): boolean => pages.has(orderId)

export const hasOpenScans = (): boolean => [...pages.values()].some((page) => page.hasScans())

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const CLOSING_OVERLAY = '[role="dialog"][data-state="closed"], [role="menu"][data-state="closed"]'

/** The picker the status was chosen in gives the focus back when it has closed; before that it would take ours. */
async function overlayClosed(): Promise<void> {
  const startedAt = Date.now()
  await wait(0)
  while (document.querySelector(CLOSING_OVERLAY) && Date.now() - startedAt < CLICK_MS) await wait(POLL_MS)
}

/** Leaves the open field, so it saves, and waits for all line saves and searches. */
async function saveOpenEdits({ queryClient, isSearching }: LineEntryPage): Promise<'saved' | 'failed' | 'timeout'> {
  const startedAt = Date.now()
  const mutationKey = workshopKeys.taskLineItemsSave()
  const cache = queryClient.getMutationCache()
  const underway = new Set(cache.findAll({ mutationKey, status: 'pending' }))
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await wait(POLL_MS)
  // An invalid value is never sent, so no save would fail for it.
  if (hasInvalidLineField()) {
    focusInvalidLineField()
    return 'failed'
  }
  while (isSearching() || queryClient.isMutating({ mutationKey }) > 0) {
    if (Date.now() - startedAt > GIVE_UP_MS) return 'timeout'
    await wait(POLL_MS)
  }
  const failed = cache
    .findAll({ mutationKey, status: 'error' })
    .some((save) => underway.has(save) || save.state.submittedAt >= startedAt - CLICK_MS)
  return failed ? 'failed' : 'saved'
}

async function settle(page: LineEntryPage): Promise<boolean> {
  await overlayClosed()
  if (page.showOpen(false)) return false
  const result = await saveOpenEdits(page)
  if (page.showOpen(result === 'timeout')) return false
  if (result !== 'saved') {
    toast.error(i18n.t('orderPage.finish.saveFailed', { ns: 'workshop' }))
    return false
  }
  // The answers of the saves reach the page with its next render.
  await wait(0)
  return true
}

const settling = new Set<string>()

/**
 * Before an order is finished, on every way there: all lines are saved and no scan or picked position is left.
 * False when one is; the user has been told and led there. True when the order is not on screen.
 */
export async function settleLineEntries(orderId: string): Promise<boolean> {
  const page = pages.get(orderId)
  if (!page) return true
  // Another finish of this order is already on its way and will ask.
  if (settling.has(orderId)) return false
  settling.add(orderId)
  try {
    return await settle(page)
  } finally {
    settling.delete(orderId)
  }
}
