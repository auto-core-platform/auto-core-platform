import { useState } from 'react'
import { format } from 'date-fns'
import { usePostingLock } from '@/api/usePostingLock'
import { keptPostingChoice } from '@/features/posting-date/posting-date'

/** Credit date and posting date of a new supplier credit (AUT-4613); the lock is that of the bill, if any. */
export function useCreditDates(billId?: string) {
    const [creditDate, setCreditDate] = useState(() => format(new Date(), 'yyyy-MM-dd'))
    const [postingChoice, setPostingChoice] = useState<string | null>(null)
    const [postingInvalid, setPostingInvalid] = useState(false)
    const lockDay = usePostingLock({ billId })
    const changeCreditDate = (next: string) => {
        setCreditDate(next)
        setPostingChoice((choice) => keptPostingChoice(choice, next))
    }
    return { creditDate, changeCreditDate, postingChoice, setPostingChoice, postingInvalid, setPostingInvalid, lockDay }
}
