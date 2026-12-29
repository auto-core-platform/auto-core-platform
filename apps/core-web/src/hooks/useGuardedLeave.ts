import { createContext, useContext } from 'react'

/** Provided by `DiscardGuardDialog`: runs `then` at once, or after the user chose to discard the typed input. */
export const GuardedLeaveContext = createContext<(then: () => void) => void>((then) => then())

export function useGuardedLeave() {
    return useContext(GuardedLeaveContext)
}
