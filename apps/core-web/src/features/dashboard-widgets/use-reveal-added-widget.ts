import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useIsMobile } from '@/hooks/use-mobile'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

const HIGHLIGHT_MS = 2500

function showCard(card: HTMLElement) {
  card.scrollIntoView?.({ block: 'center' })
  card.focus({ preventScroll: true })
  card.dataset.highlight = 'true'
  window.setTimeout(() => delete card.dataset.highlight, HIGHLIGHT_MS)
}

/**
 * What happens after a widget was added from the picker: a toast with "Edit", and once the dialog has closed the new
 * card is scrolled to, focused and highlighted. On phones the toast sits at the top: the new card is the last one on
 * the page, so a toast at the bottom would cover it. The toast goes away with the widget (failed save, removal) or the page.
 */
export function useRevealAddedWidget(widgets: readonly DashboardWidget[]) {
  const { t } = useTranslation('common')
  const isMobile = useIsMobile()
  const revealId = useRef<string | null>(null)
  const notice = useRef<{ widgetId: string; toastId: string | number; listed: boolean } | null>(null)
  const [editId, setEditId] = useState<string | null>(null)

  useEffect(() => {
    const current = notice.current
    if (!current) return
    if (widgets.some((widget) => widget.id === current.widgetId)) current.listed = true
    else if (current.listed) toast.dismiss(current.toastId)
  }, [widgets])

  useEffect(
    () => () => {
      if (notice.current) toast.dismiss(notice.current.toastId)
    },
    [],
  )

  const announce = useCallback(
    (widgetId: string) => {
      revealId.current = widgetId
      const toastId = toast.success(t('dashboard.widgetAddedToast'), {
        action: { label: t('dashboard.editWidget'), onClick: () => setEditId(widgetId) },
        position: isMobile ? 'top-center' : undefined,
      })
      notice.current = { widgetId, toastId, listed: false }
    },
    [t, isMobile],
  )

  const revealOnClose = useCallback((widgetId: string) => {
    revealId.current = widgetId
  }, [])

  /** Replaces the dialog's own focus return, which would take the focus away from the card. */
  const onCloseAutoFocus = useCallback((event: Event) => {
    const id = revealId.current
    revealId.current = null
    const card = id ? document.querySelector<HTMLElement>(`[data-widget-id="${id}"]`) : null
    if (!card) return
    event.preventDefault()
    showCard(card)
  }, [])

  const closeEdit = useCallback(() => setEditId(null), [])
  const editing = useMemo(() => widgets.find((widget) => widget.id === editId), [widgets, editId])

  return { announce, revealOnClose, onCloseAutoFocus, editing, closeEdit }
}
