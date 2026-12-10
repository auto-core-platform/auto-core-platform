import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'

/** Navigates to the order detail right after an order was created. */
export function useOpenCreatedOrder() {
  const navigate = useNavigate()
  return useCallback((order: { id: string }) => navigate(`/workshop/orders/${order.id}`), [navigate])
}
