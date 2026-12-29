import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { availableStandardFeesQueryOptions } from '@/api/standard-fees'
import type { CatalogPartSearchItem } from '@/api/types'
import { catalogSearchQueryOptions } from '@/api/workshop'
import { decideSearchEnter } from './line-search-enter'
import type { LineAmounts, PartScan } from './line-entries-context'
import { matchStandardFees } from './standard-fee-lines'
import type { TaskLineDraft } from './task-line-draft'

interface PartScansInput {
  workshopOrderId: string
  /** The part with the price of its task. */
  pricePart: (taskId: string, part: CatalogPartSearchItem) => Promise<TaskLineDraft>
  /** Adds to the lines as they are now and tells whether they were saved; null while the task takes no lines. */
  addLine: (taskId: string, draft: TaskLineDraft, amounts: LineAmounts) => Promise<boolean> | null
  /** Takes the text back into the entry field of the task; false when it is not on screen or not empty. */
  takeBack: (taskId: string, text: string) => boolean
}

const FRESH_MS = 30_000

/**
 * AUT-4056: texts sent with Enter before the search answered, for all tasks of the page. Those of one task are looked
 * up one after the other, so they end up on it in their order; what is not one clear part waits for the user.
 */
export function usePartScans(input: PartScansInput) {
  const queryClient = useQueryClient()
  const [scans, setScans] = useState<PartScan[]>([])
  /** The same list, also between two renders. */
  const list = useRef<PartScan[]>([])
  const chains = useRef(new Map<string, Promise<void>>())
  const nextId = useRef(0)
  const latest = useRef(input)
  useLayoutEffect(() => {
    latest.current = input
  })

  const change = useCallback((next: PartScan[]) => {
    list.current = next
    setScans(next)
  }, [])
  const patch = (id: number, values: Partial<PartScan>) =>
    change(list.current.map((scan) => (scan.id === id ? { ...scan, ...values } : scan)))
  const drop = (id: number) => change(list.current.filter((scan) => scan.id !== id))

  async function find(text: string) {
    const [catalog, fees] = await Promise.all([
      queryClient.fetchQuery({ ...catalogSearchQueryOptions(text, latest.current.workshopOrderId), staleTime: FRESH_MS }),
      queryClient.fetchQuery({ ...availableStandardFeesQueryOptions, staleTime: FRESH_MS }).catch(() => []),
    ])
    return decideSearchEnter(text, {
      parts: catalog.parts,
      laborCount: catalog.labor.length,
      feeCount: matchStandardFees(text, fees).length,
    })
  }

  async function resolve(scan: PartScan, known?: CatalogPartSearchItem) {
    try {
      const decision = known ? { kind: 'add' as const, part: known } : await find(scan.text)
      if (decision.kind === 'add') add(scan, await latest.current.pricePart(scan.taskId, decision.part))
      else handBack(scan, decision.kind)
    } catch {
      handBack(scan, 'failed')
    }
  }

  function add(scan: PartScan, draft: TaskLineDraft) {
    // Its task is gone, and the user was told.
    if (!list.current.some(({ id }) => id === scan.id)) return
    const saved = latest.current.addLine(scan.taskId, draft, { qty: 1, unitPrice: draft.unitPrice })
    if (!saved) return patch(scan.id, { state: 'locked' })
    drop(scan.id)
    void saved.then((ok) => {
      if (!ok) change([...list.current, { ...scan, state: 'unsaved', inField: false }])
    })
  }

  function handBack({ id, taskId, text }: PartScan, state: PartScan['state']) {
    if (!list.current.some((scan) => scan.id === id)) return
    // Only the last one may use the field: a next scan would be typed behind it.
    const isLast = !list.current.some((scan) => scan.id !== id && scan.taskId === taskId && scan.state === 'searching')
    patch(id, { state, inField: isLast && latest.current.takeBack(taskId, text) })
  }

  function run(scan: PartScan, known?: CatalogPartSearchItem) {
    const before = chains.current.get(scan.taskId) ?? Promise.resolve()
    chains.current.set(scan.taskId, before.then(() => resolve(scan, known)))
  }

  function enqueue(taskId: string, text: string, known?: CatalogPartSearchItem) {
    nextId.current += 1
    const scan: PartScan = { id: nextId.current, taskId, text, state: 'searching', inField: false }
    change([...list.current, scan])
    run(scan, known)
  }

  function retry(scan: PartScan) {
    patch(scan.id, { state: 'searching' })
    run(scan)
  }

  return { scans, list, change, enqueue, retry, drop, setInField: (id: number, inField: boolean) => patch(id, { inField }) }
}
