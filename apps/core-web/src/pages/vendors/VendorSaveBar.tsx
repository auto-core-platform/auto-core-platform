import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { useStickyBottomChromeHeight } from '@/components/layout/use-sticky-bottom-chrome-height'
import { revealFirst } from './reveal-first'
import {
  VENDOR_SAVE_SECTIONS,
  VendorSaveBarContext,
  type VendorSaveEntry,
  type VendorSaveSection,
} from './vendor-save-bar-context'

type Entries = Partial<Record<VendorSaveSection, VendorSaveEntry>>

function useSaveAll(noChanges: string) {
  const [entries, setEntries] = useState<Entries>({})
  const [saving, setSaving] = useState(false)
  const [finishedSaves, setFinishedSaves] = useState(0)
  const current = useRef<Entries>({})
  const savers = useRef(new Map<VendorSaveSection, () => Promise<unknown>>())
  const running = useRef(false)

  const publish = useCallback((id: VendorSaveSection, entry: VendorSaveEntry | null) => {
    const next = { ...current.current }
    if (entry) next[id] = entry
    else delete next[id]
    current.current = next
    setEntries(next)
  }, [])

  const setSaver = useCallback((id: VendorSaveSection, save: () => Promise<unknown>) => {
    savers.current.set(id, save)
  }, [])

  /** One card after the other, so that each keeps its own errors and conflicts. */
  const saveAll = useCallback(async () => {
    if (running.current) return
    const dirty = VENDOR_SAVE_SECTIONS.filter((id) => current.current[id]?.dirty)
    if (dirty.length === 0) {
      toast.info(noChanges)
      return
    }
    if (dirty.some((id) => current.current[id]?.blockedReason)) return
    running.current = true
    setSaving(true)
    try {
      for (const id of dirty) await savers.current.get(id)?.()
    } finally {
      running.current = false
      setSaving(false)
      setFinishedSaves((count) => count + 1)
    }
  }, [noChanges])

  const api = useMemo(() => ({ publish, setSaver, saveAll }), [publish, setSaver, saveAll])
  return { api, entries, saving, finishedSaves }
}

/** A refused field or a conflict notice may be far from the button: bring the first one into view. */
function useRevealProblem(finishedSaves: number) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (finishedSaves > 0) revealFirst(container.current, '[data-vendor-conflict], [aria-invalid="true"]')
  }, [finishedSaves])
  return container
}

type SaveBarProps = { dirty: VendorSaveEntry[]; saving: boolean; onSubmit: (event: FormEvent) => void }

/** Mounted only while something is unsaved, so the published height goes away with it (toasts stack above it). */
function SaveBar({ dirty, saving, onSubmit }: SaveBarProps) {
  const { t } = useTranslation('finance')
  const measured = useStickyBottomChromeHeight<HTMLDivElement>()
  const blockedReason = dirty.find((entry) => entry.blockedReason)?.blockedReason ?? null
  return (
    <form
      onSubmit={onSubmit}
      data-testid='vendor-save-bar'
      data-sticky-bottom-chrome=''
      data-vendor-save-bar=''
      className='sticky bottom-[var(--phone-nav-h)] z-20 rounded-md border border-border bg-background shadow-lg'
    >
      <div ref={measured} data-sticky-bottom-chrome-measure='' className='flex flex-wrap items-center justify-between gap-2 p-3'>
        <p className='min-w-0 text-sm text-muted-foreground'>
          {t('vendors.detail.saveBar.unsaved', { sections: dirty.map((entry) => entry.label).join(', ') })}
        </p>
        <div className='grid gap-1 max-sm:w-full'>
          <Button
            type='submit'
            className='min-h-11'
            disabled={saving || Boolean(blockedReason)}
            aria-describedby={disabledReasonDescribedBy('vendor-save-reason', blockedReason)}
          >
            {t('vendors.detail.saveBar.save')}
          </Button>
          <DisabledReason id='vendor-save-reason' reason={blockedReason} />
        </div>
      </div>
    </form>
  )
}

/** One "Speichern" for every changed card of the supplier file (AUT-3710). */
export function VendorSaveBar({ children }: { children: ReactNode }) {
  const { t } = useTranslation('finance')
  const { api, entries, saving, finishedSaves } = useSaveAll(t('vendors.detail.conflict.noChanges'))
  const container = useRevealProblem(finishedSaves)
  const dirty = VENDOR_SAVE_SECTIONS.flatMap((id) => (entries[id]?.dirty ? [entries[id]] : []))
  return (
    <VendorSaveBarContext.Provider value={api}>
      <div ref={container} className='space-y-6'>
        {children}
        {dirty.length > 0 && (
          <SaveBar
            dirty={dirty}
            saving={saving}
            onSubmit={(event) => {
              event.preventDefault()
              void api.saveAll()
            }}
          />
        )}
      </div>
    </VendorSaveBarContext.Provider>
  )
}
