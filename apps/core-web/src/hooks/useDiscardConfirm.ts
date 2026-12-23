import { useEffect, useRef, useState, type FocusEvent } from 'react'

type Options = {
    isOpen: boolean
    /** Read when a close is asked for: whether closing would lose input. */
    hasChanges: () => boolean
    onOpenChange: (open: boolean) => void
}

/**
 * Asks before a form dialog is closed with changed input. Route Escape, a click outside, the close button and
 * "Cancel" through `requestOpenChange`; a close after a successful save calls `onOpenChange` directly.
 */
export function useDiscardConfirm({ isOpen, hasChanges, onOpenChange }: Options) {
    const [asking, setAsking] = useState(false)
    /** Where the focus goes back to when the user keeps editing. */
    const lastFocused = useRef<HTMLElement | null>(null)
    const discarded = useRef(false)

    useEffect(() => {
        if (!isOpen) setAsking(false)
    }, [isOpen])

    const requestOpenChange = (next: boolean) => {
        if (next || !hasChanges()) return onOpenChange(next)
        discarded.current = false
        setAsking(true)
    }

    return {
        requestOpenChange,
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
                onOpenChange(false)
            },
            onCloseAutoFocus: (event: Event) => {
                // Discarding closes the form dialog too, which hands the focus back to its opener itself.
                event.preventDefault()
                if (!discarded.current) lastFocused.current?.focus()
            },
        },
    }
}
