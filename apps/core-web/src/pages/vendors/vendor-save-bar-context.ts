import { createContext, useContext, useEffect } from 'react'

/** The cards of the supplier file that are saved by the shared bar (AUT-3710), in save order. */
export const VENDOR_SAVE_SECTIONS = ['address', 'ordering', 'bank', 'paymentTerms', 'costType'] as const
export type VendorSaveSection = (typeof VENDOR_SAVE_SECTIONS)[number]

export type VendorSaveEntry = {
  label: string
  dirty: boolean
  /** Why this card cannot be saved yet; blocks the shared button. */
  blockedReason: string | null
}

export type VendorSaveBarApi = {
  publish: (id: VendorSaveSection, entry: VendorSaveEntry | null) => void
  setSaver: (id: VendorSaveSection, save: () => Promise<unknown>) => void
  saveAll: () => Promise<void>
}

export const VendorSaveBarContext = createContext<VendorSaveBarApi | null>(null)

/** Registers a card with the shared save bar. Returns the submit handler for the card's form (Enter saves all). */
export function useVendorSaveEntry(
  id: VendorSaveSection,
  { label, dirty, blockedReason = null, save }: { label: string; dirty: boolean; blockedReason?: string | null; save: () => Promise<unknown> },
) {
  const api = useContext(VendorSaveBarContext)
  if (!api) throw new Error('useVendorSaveEntry needs a VendorSaveBar')
  const { publish, setSaver, saveAll } = api
  useEffect(() => setSaver(id, save))
  useEffect(() => {
    publish(id, { label, dirty, blockedReason })
    return () => publish(id, null)
  }, [publish, id, label, dirty, blockedReason])
  return (event: { preventDefault: () => void }) => {
    event.preventDefault()
    void saveAll()
  }
}
