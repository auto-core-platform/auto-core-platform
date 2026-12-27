import { useCallback, useRef, useState } from 'react'

/** Opens the preview of a draft only after `save` stored it; `onRefused` runs when it could not. */
export function useInvoiceDraftPreview(save: () => Promise<boolean>, onRefused?: () => void) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  const openPreview = useCallback(async () => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      if (await save()) setOpen(true)
      else onRefused?.()
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [save, onRefused])

  const close = useCallback(() => setOpen(false), [])

  return { open, saving, openPreview, close }
}
