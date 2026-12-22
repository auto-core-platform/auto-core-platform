import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useEmployees, type Employee } from '@/api/employees'
import type { VehicleSale } from '@/api/vehicle-stock'

/** Active employees a sale or report can be assigned to; empty while loading or without access. */
export function useSellerEmployees(): Employee[] {
  const { data } = useEmployees({ fetchAll: true, enabled: can(useAccess(), 'employee.read') })
  return useMemo(() => (data?.data ?? []).filter((employee) => employee.isActive !== false), [data])
}

/** The employee linked to the signed-in user, if any. */
function findOwnEmployee(employees: Employee[], userId: string | undefined): Employee | undefined {
  return userId ? employees.find((employee) => employee.userId === userId) : undefined
}

/** Seller of a sale: the stored one, or for a new sale the signed-in user's employee until the user picks someone else. */
export function useVehicleSaleSeller(existing: VehicleSale | undefined) {
  const { id = 'new' } = useParams()
  const employees = useSellerEmployees()
  const userId = useAuthSession()?.data?.userId
  const [sellerId, setSellerId] = useState<string | null>(null)
  const touched = useRef(false)
  const hydratedSaleId = useRef<string | null>(null)
  const adoptedSaleId = useRef<string | null>(null)

  useEffect(() => {
    if (!existing || hydratedSaleId.current === existing.id) return
    hydratedSaleId.current = existing.id
    const stored = existing.seller_employee_id ?? null
    if (adoptedSaleId.current !== existing.id) setSellerId(stored)
    // A sale created here: a pick made meanwhile wins; without one, the seller the server assigned is taken over,
    // so the next save does not clear it.
    else if (!touched.current) setSellerId((current) => current ?? stored)
    touched.current = true
  }, [existing])

  const adoptSale = useCallback((saleId: string) => {
    adoptedSaleId.current = saleId
  }, [])

  const ownId = id === 'new' ? findOwnEmployee(employees, userId)?.id : undefined
  useEffect(() => {
    if (ownId && !touched.current) setSellerId(ownId)
  }, [ownId])

  const selectSeller = (next: string | null) => {
    touched.current = true
    setSellerId(next)
  }
  return { sellerId, selectSeller, employees, adoptSale }
}
