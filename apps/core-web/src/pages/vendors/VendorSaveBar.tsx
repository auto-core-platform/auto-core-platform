import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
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
  const current = useRef<Entries>({})
  const savers = useRef(new Map<VendorSaveSection, () => Promise<void>>())
  const running = useRef(false)

  const publish = useCallback((id: VendorSaveSection, entry: VendorSaveEntry | null) => {
    const next = { ...current.current }
    if (entry) next[id] = entry
    else delete next[id]
    current.current = next
    setEntries(next)
  }, [])

  const setSaver = useCallback((id: VendorSaveSection, save: () => Promise<void>) => {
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
    }
  }, [noChanges])

  const api = useMemo(() => ({ publish, setSaver, saveAll }), [publish, setSaver, saveAll])
  return { api, entries, saving }
}

/** A refused field may be far from the button: bring the first one into view. */
function useFocusFirstInvalid(saving: boolean) {
  const container = useRef<HTMLDivElement>(null)
  const wasSaving = useRef(false)
  useEffect(() => {
    if (wasSaving.current && !saving) {
      container.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    }
    wasSaving.current = saving
  }, [saving])
  return container
}

function SaveBar({ entries, saving, onSubmit }: { entries: Entries; saving: boolean; onSubmit: (event: FormEvent) => void }) {
  const { t } = useTranslation('finance')
  const dirty = VENDOR_SAVE_SECTIONS.flatMap((id) => (entries[id]?.dirty ? [entries[id]] : []))
  if (dirty.length === 0) return null
  const blockedReason = dirty.find((entry) => entry.blockedReason)?.blockedReason ?? null
  return (
    <form
      onSubmit={onSubmit}
      data-testid='vendor-save-bar'
      className='sticky bottom-[var(--phone-nav-h)] z-20 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background p-3 shadow-lg'
    >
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
    </form>
  )
}

/** One "Speichern" for every changed card of the supplier file (AUT-3710). */
export function VendorSaveBar({ children }: { children: ReactNode }) {
  const { t } = useTranslation('finance')
  const { api, entries, saving } = useSaveAll(t('vendors.detail.conflict.noChanges'))
  const container = useFocusFirstInvalid(saving)
  return (
    <VendorSaveBarContext.Provider value={api}>
      <div ref={container} className='space-y-6'>
        {children}
        <SaveBar
          entries={entries}
          saving={saving}
          onSubmit={(event) => {
            event.preventDefault()
            void api.saveAll()
          }}
        />
      </div>
    </VendorSaveBarContext.Provider>
  )
}
