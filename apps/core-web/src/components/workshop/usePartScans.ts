import { useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { availableStandardFeesQueryOptions } from '@/api/standard-fees'
import type { CatalogPartSearchItem } from '@/api/types'
import { catalogSearchQueryOptions } from '@/api/workshop'
import { decideSearchEnter } from './line-search-enter'
import { matchStandardFees } from './standard-fee-lines'

export interface PartScan {
  id: number
  text: string
  state: 'searching' | 'none' | 'choose' | 'failed'
}

interface PartScansInput {
  workshopOrderId: string
  addPart: (part: CatalogPartSearchItem) => Promise<void>
  /** Takes the text back into the entry field; false while the user is typing something else there. */
  returnText: (text: string) => boolean
}

const FRESH_MS = 30_000

/**
 * AUT-4056: texts sent with Enter before the search answered. They are looked up one after the other, so scans end up
 * on the task in their order; what is not one clear part goes back to the user.
 */
export function usePartScans({ workshopOrderId, addPart, returnText }: PartScansInput) {
  const queryClient = useQueryClient()
  const [scans, setScans] = useState<PartScan[]>([])
  const chain = useRef<Promise<void>>(Promise.resolve())
  const nextId = useRef(0)
  const waiting = useRef(0)
  const latest = useRef({ addPart, returnText })
  useLayoutEffect(() => {
    latest.current = { addPart, returnText }
  })

  const drop = (id: number) => setScans((list) => list.filter((scan) => scan.id !== id))

  async function find(text: string) {
    const [catalog, fees] = await Promise.all([
      queryClient.fetchQuery({ ...catalogSearchQueryOptions(text, workshopOrderId), staleTime: FRESH_MS }),
      queryClient.fetchQuery({ ...availableStandardFeesQueryOptions, staleTime: FRESH_MS }).catch(() => []),
    ])
    return decideSearchEnter(text, {
      parts: catalog.parts,
      laborCount: catalog.labor.length,
      feeCount: matchStandardFees(text, fees).length,
    })
  }

  async function resolve({ id, text }: PartScan, known?: CatalogPartSearchItem) {
    try {
      const decision = known ? { kind: 'add' as const, part: known } : await find(text)
      if (decision.kind === 'add') {
        await latest.current.addPart(decision.part)
        drop(id)
        return
      }
      handBack(id, text, decision.kind)
    } catch {
      handBack(id, text, 'failed')
    }
  }

  function handBack(id: number, text: string, state: PartScan['state']) {
    // Only the last one may use the field: a next scan would be typed behind it.
    if (waiting.current === 1 && latest.current.returnText(text)) drop(id)
    else setState(id, state)
  }

  function setState(id: number, state: PartScan['state']) {
    setScans((list) => list.map((scan) => (scan.id === id ? { ...scan, state } : scan)))
  }

  function run(work: () => Promise<void>) {
    waiting.current += 1
    chain.current = chain.current.then(work).finally(() => {
      waiting.current -= 1
    })
  }

  function open(text: string): PartScan {
    nextId.current += 1
    const scan: PartScan = { id: nextId.current, text, state: 'searching' }
    setScans((list) => [...list, scan])
    return scan
  }

  function enqueue(text: string, known?: CatalogPartSearchItem) {
    const scan = open(text)
    run(() => resolve(scan, known))
  }

  function retry(scan: PartScan) {
    setState(scan.id, 'searching')
    run(() => resolve(scan))
  }

  /** Keeps a text that the next scan pushed out of the field; it had its answer already. */
  function keep(text: string) {
    const { id } = open(text)
    run(() =>
      find(text).then(
        (decision) => setState(id, decision.kind === 'none' ? 'none' : 'choose'),
        () => setState(id, 'failed'),
      ),
    )
  }

  return { scans, enqueue, retry, keep, drop }
}
