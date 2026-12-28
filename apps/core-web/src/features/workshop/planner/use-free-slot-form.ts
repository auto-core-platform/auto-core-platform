import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { ACTION_DIALOG_SEARCH_PARAM, useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { SLOT_SEARCH_DEFAULT_HOURS } from './free-slots'
import {
  readSlotDraft,
  readSubmittedSearch,
  toSlotSearch,
  withKnownBay,
  writeSlotSearch,
  type SlotDraft,
} from './free-slot-url'
import { useLiveSlotSearch } from './useLiveSlotSearch'

/** `?action=find-slot&hours=3`: the target of the Cmd+K command "Freier Termin 3 h". */
export const FREE_SLOT_SEARCH_ACTION_ID = 'find-slot'

export function useFreeSlotForm(bayIds: string[]) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [draft, setDraft] = React.useState(() => readSlotDraft(withKnownBay(searchParams, bayIds)))
  const [dateUnread, setDateUnread] = React.useState(false)
  const { search, submitted, stale, invalid, apply } = useLiveSlotSearch(toSlotSearch(draft), dateUnread, () =>
    readSubmittedSearch(withKnownBay(searchParams, bayIds)),
  )

  // The shown search lives in the URL. A Cmd+K link still being handled is left alone.
  const linkPending = searchParams.get(ACTION_DIALOG_SEARCH_PARAM) === FREE_SLOT_SEARCH_ACTION_ID
  React.useEffect(() => {
    if (!submitted || linkPending) return
    const next = new URLSearchParams(searchParams)
    writeSlotSearch(next, search)
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true })
  }, [submitted, linkPending, search, searchParams, setSearchParams])

  const edit = (patch: Partial<SlotDraft>) => setDraft((previous) => ({ ...previous, ...patch }))

  const hoursParam = searchParams.get('hours')
  const onActionLink = React.useCallback(
    (actionId: string) => {
      if (actionId !== FREE_SLOT_SEARCH_ACTION_ID) return false
      const next = { ...draft, hours: hoursParam ?? String(SLOT_SEARCH_DEFAULT_HOURS) }
      setDraft(next)
      apply(toSlotSearch(next))
      return (params: URLSearchParams) => params.delete('hours')
    },
    [apply, draft, hoursParam],
  )
  useActionParamDispatch(onActionLink)

  return { draft, search, stale, invalid, edit, submit: () => apply(toSlotSearch(draft)), setDateUnread }
}
