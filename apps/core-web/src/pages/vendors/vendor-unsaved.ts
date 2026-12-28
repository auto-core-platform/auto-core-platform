import { createContext, useContext, useEffect, useRef, type RefObject } from 'react'

/** A part of the vendor page that holds input behind its own "save" (AUT-3709). */
export type UnsavedPart = {
  title: string
  dirty: boolean
  /** Resolves `false` when nothing could be saved; the part then shows why. */
  save: () => Promise<boolean>
  form: RefObject<HTMLFormElement | null>
}

export type RegisterUnsavedPart = (read: () => UnsavedPart) => () => void

export const VendorUnsavedContext = createContext<RegisterUnsavedPart | null>(null)

/**
 * Reports a part to the page's leave question and returns the ref for its form. Without a provider (card on its own)
 * nothing happens.
 */
export function useVendorUnsaved(input: Omit<UnsavedPart, 'form'>) {
  const form = useRef<HTMLFormElement>(null)
  const part = { ...input, form }
  const register = useContext(VendorUnsavedContext)
  const latest = useRef(part)
  useEffect(() => {
    latest.current = part
  })
  useEffect(() => register?.(() => latest.current), [register])
  return form
}
