import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { MechanicOrderTasks } from './MechanicOrderTasks'
import MechanicTyreReportPage from './MechanicTyreReportPage'

/** `/workshop/orders/:id` for mechanics: the own tasks, or the tyre report when it was asked for. */
export default function MechanicOrderPage() {
  const { id } = useParams<{ id: string }>()
  const [search] = useSearchParams()
  const asksForTyres = search.has('taskId') || search.get('action') === 'recordTyreMeasurement'
  // Closing the measurement dialog drops `?action`; the report must stay on screen.
  const [tyreOrderId, setTyreOrderId] = useState(asksForTyres ? id : undefined)
  if (asksForTyres && tyreOrderId !== id) setTyreOrderId(id)

  if (!id) return null
  if (asksForTyres || tyreOrderId === id) return <MechanicTyreReportPage />
  return <MechanicOrderTasks orderId={id} />
}
