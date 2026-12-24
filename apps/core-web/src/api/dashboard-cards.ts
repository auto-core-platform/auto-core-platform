import { useContext, useMemo } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchJsonWithAuth, getErrorMessage } from '@/api/api-error'
import { cardRequestInit } from '@/api/card-request-timeout'
import type { components } from '@/api/generated/openapi'
import { DashboardWidgetsScopeContext } from '@/features/dashboard-widgets/dashboard-widgets-scope'
import { optimisticMutationOptions } from '@/lib/optimistic-mutation'

export type DashboardFixedCard = components['schemas']['SetDashboardCardHiddenDto']['card']
type HiddenCardsResponse = components['schemas']['DashboardHiddenCardsResponseDto']
type SetCardHidden = { card: DashboardFixedCard; hide: boolean }

const PATH = '/api/dashboard-widgets/hidden-cards'

function toggled(hidden: DashboardFixedCard[], card: DashboardFixedCard, hide: boolean): DashboardFixedCard[] {
  const others = hidden.filter((key) => key !== card)
  return hide ? [...others, card] : others
}

/**
 * The fixed dashboard cards this user has hidden in the active tenant (AUT-2851). Without a tenant nothing can be
 * stored (`canHide` false). `ready` is false while loading, so a hidden card never flashes up or sends its request.
 * A list that cannot be loaded hides nothing: a card is better shown than lost.
 */
export function useHiddenDashboardCards() {
  const { t } = useTranslation('common')
  const scope = useContext(DashboardWidgetsScopeContext)
  const tenantId = scope?.tenantId ?? null
  const queryKey = ['dashboard-widgets', 'hidden-cards', tenantId, scope?.userKey] as const
  const query = useQuery({
    queryKey,
    enabled: Boolean(tenantId),
    queryFn: ({ signal }) =>
      fetchJsonWithAuth<HiddenCardsResponse>(PATH, 'Failed to load hidden dashboard cards', cardRequestInit(signal, { cardTimeout: true })),
    // The fixed cards wait for this answer: fail open at once instead of retrying.
    retry: false,
  })

  const mutation = useMutation({
    ...optimisticMutationOptions<HiddenCardsResponse, SetCardHidden>({
      queryKey,
      mutationKey: [...queryKey, 'set'],
      entityId: ({ card }) => card,
      apply: (current, { card, hide }) => ({ hidden: toggled(current.hidden, card, hide) }),
      revert: (current, { card, hide }) => ({ hidden: toggled(current.hidden, card, !hide) }),
    }),
    mutationFn: ({ card, hide }: SetCardHidden) =>
      fetchJsonWithAuth<HiddenCardsResponse>(PATH, 'Failed to save hidden dashboard cards', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card, hidden: hide }),
      }),
  })

  const list = query.data?.hidden
  const hidden = useMemo(() => new Set<string>(list ?? []), [list])

  return {
    hidden,
    ready: !tenantId || !query.isPending,
    canHide: Boolean(tenantId),
    setHidden: (card: DashboardFixedCard, hide: boolean) => {
      // Not `mutate` callbacks: those only fire for the latest of several quick toggles.
      mutation.mutateAsync({ card, hide }).catch((error: unknown) => toast.error(getErrorMessage(error, t('dashboard.cardsSaveFailed'))))
    },
  }
}
