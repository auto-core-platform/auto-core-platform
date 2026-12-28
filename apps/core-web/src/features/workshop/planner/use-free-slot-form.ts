import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { hoursToMinutes, SLOT_SEARCH_DEFAULT_HOURS } from './free-slots'
import {
  readSlotDraft,
  readSlotSearch,
  withKnownBay,
  writeSlotSearch,
  type SlotDraft,
} from './free-slot-url'

/** `?action=find-slot&hours=3`: the target of the Cmd+K command "Freier Termin 3 h". */
export const FREE_SLOT_SEARCH_ACTION_ID = 'find-slot'

export function useFreeSlotForm(bayIds: string[]) {
  const [searchParams, setSearchParams] = useSearchParams()
  const slotParams = withKnownBay(searchParams, bayIds)
  const search = readSlotSearch(slotParams)
  const [draft, setDraft] = React.useState(() => readSlotDraft(slotParams))
  const [invalid, setInvalid] = React.useState(false)

  // A search that arrives through the URL ("back", a link) fills the form again.
  const urlKey = JSON.stringify(search)
  const [syncedKey, setSyncedKey] = React.useState(urlKey)
  if (urlKey !== syncedKey) {
    setSyncedKey(urlKey)
    if (search) setDraft(readSlotDraft(slotParams))
  }

  const submit = (next: SlotDraft) => {
    setDraft(next)
    setInvalid(hoursToMinutes(next.hours) === null)
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous)
        writeSlotSearch(params, next)
        return params
      },
      { replace: true },
    )
  }

  const edit = (patch: Partial<SlotDraft>) => setDraft({ ...draft, ...patch })

  /** Filter chips: one click is enough while a search is on screen. */
  const filter = (patch: Partial<SlotDraft>) => {
    if (search) submit({ ...draft, ...patch })
    else edit(patch)
  }

  const hoursParam = searchParams.get('hours')
  const onActionLink = React.useCallback(
    (actionId: string) => {
      if (actionId !== FREE_SLOT_SEARCH_ACTION_ID) return false
      const next = { ...draft, hours: hoursParam ?? String(SLOT_SEARCH_DEFAULT_HOURS) }
      setDraft(next)
      setInvalid(hoursToMinutes(next.hours) === null)
      return (params: URLSearchParams) => {
        params.delete('hours')
        writeSlotSearch(params, next)
      }
    },
    [draft, hoursParam],
  )
  useActionParamDispatch(onActionLink)

  return { draft, search, invalid, edit, filter, submit }
}
