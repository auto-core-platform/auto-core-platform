import type { Access } from '@/access/access'
import { useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'

import {
  executeEntityAction,
  findEntityActionById,
  type EntityActionDefinition,
} from './entity-action'

export const ACTION_DIALOG_SEARCH_PARAM = 'action'

export function buildActionDialogHref(
  pathname: string,
  actionId: string,
  search = '',
): string {
  const params = new URLSearchParams(search)
  params.set(ACTION_DIALOG_SEARCH_PARAM, actionId)
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}

export function useActionDialogParam(actionId: string | readonly string[]) {
  const [searchParams, setSearchParams] = useSearchParams()
  const ids = typeof actionId === 'string' ? [actionId] : actionId
  const primaryId = ids[0] ?? ''
  const current = searchParams.get(ACTION_DIALOG_SEARCH_PARAM)
  const open = current !== null && ids.includes(current)

  const onOpenChange = useCallback(
    (nextOpen: boolean) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextOpen) {
            next.set(ACTION_DIALOG_SEARCH_PARAM, primaryId)
          } else {
            next.delete(ACTION_DIALOG_SEARCH_PARAM)
          }
          return next
        },
        { replace: true },
      )
    },
    [primaryId, setSearchParams],
  )

  return { open, onOpenChange }
}

/** One-shot variant for pages that keep their own open state: `?action=<id>` calls `onOpen`, then leaves the URL. */
export function useActionParamOpen(actionId: string | readonly string[], onOpen: () => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const current = searchParams.get(ACTION_DIALOG_SEARCH_PARAM)
  const matches = current !== null && (typeof actionId === 'string' ? [actionId] : actionId).includes(current)

  useEffect(() => {
    if (!matches) return
    onOpen()
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete(ACTION_DIALOG_SEARCH_PARAM)
        return next
      },
      { replace: true },
    )
  }, [matches, onOpen, setSearchParams])
}

/** A URL change a dispatch wants to make; it is applied in the same update that removes `?action=`. */
export type ActionParamEdit = (params: URLSearchParams) => void

/**
 * For pages whose registry actions run page handlers: `?action=<id>` calls `dispatch(id)`. When it returns true
 * (the page owns the id) the param leaves the URL; ids it does not know stay for other listeners.
 * A dispatch that changes the URL itself returns that change as an `ActionParamEdit`: two separate search-param
 * updates in one effect would drop the first one.
 * A dispatch that returns false (data still loading) runs again once its identity changes.
 */
export function useActionParamDispatch(dispatch: (actionId: string) => boolean | ActionParamEdit) {
  const [searchParams, setSearchParams] = useSearchParams()
  const current = searchParams.get(ACTION_DIALOG_SEARCH_PARAM)
  // The id this link already ran: a re-render before the URL update must not run it twice.
  const handledRef = useRef<string | null>(null)

  useEffect(() => {
    if (current === null) {
      handledRef.current = null
      return
    }
    if (handledRef.current === current) return
    const result = dispatch(current)
    if (!result) return
    handledRef.current = current
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (typeof result === 'function') result(next)
        next.delete(ACTION_DIALOG_SEARCH_PARAM)
        return next
      },
      { replace: true },
    )
  }, [current, dispatch, setSearchParams])
}

/**
 * Runs `?action=<id>` (a definition or child id) on a record page with the same gate as the page button.
 * Waits while the member's access or the record is still loading.
 */
export function useRegistryActionParam<TRecord, TRunContext>(
  definitions: EntityActionDefinition<TRecord, TRunContext>[],
  record: TRecord | null | undefined,
  runContext: TRunContext,
  access: Access,
) {
  const dispatch = useCallback(
    (actionId: string) => {
      if (!record || !access.ready) return false
      const action = findEntityActionById(definitions, actionId, record, runContext)
      if (!action) return false
      if (action.isAllowed(access) && action.isEnabled(record)) {
        executeEntityAction(action, record, runContext)
      }
      return true
    },
    [definitions, record, access, runContext],
  )
  useActionParamDispatch(dispatch)
}
