import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { fetchDamagePhoto, useTransportClaims, type TransportClaim } from '@/api/vehicle-arrival'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { createTransportClaimActions, type TransportClaimContext } from '@/features/actions/vehicle-arrival-actions'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { formatCurrency, formatIsoDateOnlyLocalized } from '@/lib/format'
import { ClaimEditDialog, ClaimRefundDialog } from './TransportClaimDialogs'

type Dialog = { kind: 'edit' | 'refund'; claimId: string } | null

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  )
}

function ClaimFacts({ claim }: { claim: TransportClaim }) {
  const { t, i18n } = useTranslation('vehicleStock')
  const money = (value: string | null) => (value === null ? t('shared.emDash') : formatCurrency(Number(value)))
  const day = (value: string | null) => (value === null ? t('shared.emDash') : formatIsoDateOnlyLocalized(value.slice(0, 10), i18n.language))
  return (
    <dl className="space-y-1 text-sm">
      <Fact label={t('arrival.claims.number')} value={claim.claim_number ?? t('shared.emDash')} />
      <Fact label={t('arrival.claims.reportedOn')} value={day(claim.reported_on)} />
      <Fact label={t('arrival.claims.followUp')} value={day(claim.follow_up_on)} />
      <Fact label={t('arrival.claims.expected')} value={money(claim.expected_amount)} />
      {claim.refund_amount !== null && (
        <Fact
          label={t(claim.refund_ledger_entry_id ? 'arrival.claims.refundOnCar' : 'arrival.claims.refundSeparate')}
          value={money(claim.refund_amount)}
        />
      )}
      {claim.repair_cost !== null && <Fact label={t('arrival.claims.repairCost')} value={money(claim.repair_cost)} />}
      {claim.difference !== null && <Fact label={t('arrival.claims.difference')} value={money(claim.difference)} />}
    </dl>
  )
}

/** A photo is large, so it is loaded only when asked for. */
function DamagePhoto({ damageId }: { damageId: string }) {
  const { t } = useTranslation('vehicleStock')
  const [photo, setPhoto] = useState<string>()
  const [failed, setFailed] = useState(false)
  if (photo) return <img src={photo} alt={t('arrival.photo')} className="h-32 rounded-md object-cover" />
  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        data-action-exempt="ui-state"
        onClick={() => {
          setFailed(false)
          fetchDamagePhoto(damageId).then(
            (result) => setPhoto(result.photo_data_url),
            () => setFailed(true),
          )
        }}
      >
        {t('arrival.showPhoto')}
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('arrival.loadFailed')}
        </p>
      )}
    </div>
  )
}

type CardProps = {
  claim: TransportClaim
  actions: ReturnType<typeof createTransportClaimActions>
  context: TransportClaimContext
  access: ReturnType<typeof useActionAccess>
}

function ClaimCard({ claim, actions, context, access }: CardProps) {
  const { t } = useTranslation('vehicleStock')
  const { vehicle, damages, missing_items: missing } = claim.check
  const photographed = damages.find((damage) => damage.has_photo)
  const record = { id: claim.id, refunded: claim.refund_amount !== null }
  return (
    <li className="space-y-3 rounded-lg border border-muted p-4">
      <div>
        <Link className="flex min-h-11 items-center font-medium underline" to={`/vehicle-stock/${vehicle.id}`}>
          {`${vehicle.make} ${vehicle.model} ${vehicle.plate ?? vehicle.vin ?? ''}`}
        </Link>
        <p className="text-sm">
          {t(`arrival.claims.against.${claim.against}`)}
          {claim.vendor ? ` · ${claim.vendor.name}` : ''}
        </p>
        <p className="text-sm text-muted-foreground">
          {(claim.against === 'CARRIER' ? damages.map((damage) => damage.place) : missing).join(', ')}
        </p>
      </div>
      {claim.against === 'CARRIER' && photographed && <DamagePhoto damageId={photographed.id} />}
      <ClaimFacts claim={claim} />
      <div className="flex flex-wrap gap-2">
        <RegistryActionButton action={actions.edit} record={record} runContext={context} access={access} className="min-h-11" />
        <RegistryActionButton action={actions.refund} record={record} runContext={context} access={access} className="min-h-11" />
      </div>
    </li>
  )
}

function ClaimList({ failed, claims, ...card }: Omit<CardProps, 'claim'> & { failed: boolean; claims: TransportClaim[] | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (failed) return <p role="alert">{t('arrival.loadFailed')}</p>
  if (claims?.length === 0) return <p className="text-muted-foreground">{t('arrival.claims.empty')}</p>
  return (
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {claims?.map((claim) => <ClaimCard key={claim.id} claim={claim} {...card} />)}
    </ul>
  )
}

export default function TransportDamagesPage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const access = useActionAccess()
  const claims = useTransportClaims()
  const { error } = claims
  const data = useMemo(() => claims.data?.pages.flatMap((page) => page.data), [claims.data])
  const [dialog, setDialog] = useState<Dialog>(null)
  const actions = useMemo(() => createTransportClaimActions(t), [t])
  const definitions = useMemo(() => [actions.edit, actions.refund], [actions])
  const context = useMemo(
    () => ({
      edit: (claimId: string) => setDialog({ kind: 'edit', claimId }),
      refund: (claimId: string) => setDialog({ kind: 'refund', claimId }),
    }),
    [],
  )
  const records = useMemo(
    () => (data ?? []).map((claim) => ({ id: claim.id, refunded: claim.refund_amount !== null })),
    [data],
  )
  usePublishMountedRecordActions('transport_claim_list', records, definitions, context, access, t('arrival.claims.title'))
  const selected = data?.find((claim) => claim.id === dialog?.claimId)

  return (
    <div className="space-y-4">
      <PageHeader title={t('arrival.claims.title')} />
      <ClaimList failed={Boolean(error)} claims={data} actions={actions} context={context} access={access} />
      {claims.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full"
          data-action-exempt="ui-state"
          disabled={claims.isFetchingNextPage}
          onClick={() => void claims.fetchNextPage()}
        >
          {t('arrival.claims.loadMore')}
        </Button>
      )}
      {selected && dialog?.kind === 'edit' && <ClaimEditDialog claim={selected} onClose={() => setDialog(null)} />}
      {selected && dialog?.kind === 'refund' && <ClaimRefundDialog claim={selected} onClose={() => setDialog(null)} />}
    </div>
  )
}
