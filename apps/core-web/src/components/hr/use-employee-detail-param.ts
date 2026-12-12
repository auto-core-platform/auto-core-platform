import * as React from 'react'
import { useSearchParams } from 'react-router-dom'

export const EMPLOYEE_DETAIL_PARAM = 'employee'

/** The open employee detail lives in `?employee=<id>`: shareable, survives reload, Back closes it. */
export function useEmployeeDetailParam() {
  const [searchParams, setSearchParams] = useSearchParams()
  const employeeId = searchParams.get(EMPLOYEE_DETAIL_PARAM) || null

  const openEmployee = React.useCallback(
    (id: string) => {
      setSearchParams((current) => {
        const next = new URLSearchParams(current)
        next.set(EMPLOYEE_DETAIL_PARAM, id)
        return next
      })
    },
    [setSearchParams],
  )

  // Replace keeps the closed detail from becoming a history entry Back would reopen.
  const closeEmployee = React.useCallback(() => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete(EMPLOYEE_DETAIL_PARAM)
        return next
      },
      { replace: true },
    )
  }, [setSearchParams])

  return { employeeId, openEmployee, closeEmployee }
}
