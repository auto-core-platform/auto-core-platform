import { useEffect, useRef, useState, type FocusEvent } from 'react'
import type { FieldValues, UseFormReturn } from 'react-hook-form'

import { isSameInput } from '@/lib/changed-input'

type Options<T extends FieldValues> = {
    isOpen: boolean
    /** Compared with its default values when a close is asked for; left out by a dialog without a form. */
    form?: Pick<UseFormReturn<T>, 'getValues' | 'formState'>
    /** Input the dialog keeps outside the form, read at the same moment: what it holds now and what it started with. */
    extras?: () => readonly [current: unknown, initial: unknown]
    onOpenChange: (open: boolean) => void
}

/**
 * Asks before a form dialog is closed with changed input. Route Escape, a click outside, the close button and
 * "Cancel" through `requestOpenChange`; a close after a successful save calls `onOpenChange` directly.
 */
export function useDiscardConfirm<T extends FieldValues>({ isOpen, form, extras, onOpenChange }: Options<T>) {
    const [asking, setAsking] = useState(false)
    /** Where the focus goes back to when the user keeps editing. */
    const lastFocused = useRef<HTMLElement | null>(null)
    const discarded = useRef(false)
    /** What "discard" does instead of only closing, when the close was asked for in order to go somewhere else. */
    const leave = useRef<(() => void) | null>(null)

    useEffect(() => {
        if (!isOpen) setAsking(false)
    }, [isOpen])

    const hasChanges = () => {
        const [current, initial] = extras?.() ?? []
        return !isSameInput([form?.getValues(), current], [form?.formState.defaultValues, initial])
    }

    const ask = (then: (() => void) | null) => {
        leave.current = then
        discarded.current = false
        setAsking(true)
    }

    const requestOpenChange = (next: boolean) => {
        if (next || !hasChanges()) return onOpenChange(next)
        ask(null)
    }

    return {
        requestOpenChange,
        /** For a link out of the dialog: `then` closes and navigates, at once or after "discard". */
        requestLeave: (then: () => void) => (hasChanges() ? ask(then) : then()),
        /** For the form dialog's content. */
        onFocusCapture: (event: FocusEvent<HTMLElement>) => {
            lastFocused.current = event.target
        },
        confirmProps: {
            open: isOpen && asking,
            onKeep: () => setAsking(false),
            onDiscard: () => {
                discarded.current = true
                setAsking(false)
                if (leave.current) leave.current()
                else onOpenChange(false)
            },
            onCloseAutoFocus: (event: Event) => {
                // Discarding closes the form dialog too, which hands the focus back to its opener itself.
                event.preventDefault()
                if (!discarded.current) lastFocused.current?.focus()
            },
        },
    }
}
