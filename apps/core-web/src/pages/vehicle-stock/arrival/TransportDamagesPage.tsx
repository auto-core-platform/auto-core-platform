import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useTransportClaims, type TransportClaim } from '@/api/vehicle-arrival'
import { PageHeader } from '@/components/layout/PageHeader'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { createTransportClaimActions } from '@/features/actions/vehicle-arrival-actions'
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

export default function TransportDamagesPage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const access = useActionAccess()
  const { data, error } = useTransportClaims()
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
      {error ? (
        <p role="alert">{t('arrival.loadFailed')}</p>
      ) : data?.length === 0 ? (
        <p className="text-muted-foreground">{t('arrival.claims.empty')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data?.map((claim) => {
            const { vehicle, damages, missing_items: missing } = claim.check
            const photo = damages.find((damage) => damage.photo_data_url)?.photo_data_url
            const record = { id: claim.id, refunded: claim.refund_amount !== null }
            return (
              <li key={claim.id} className="space-y-3 rounded-lg border border-muted p-4">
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
                {claim.against === 'CARRIER' && photo && (
                  <img src={photo} alt={t('arrival.photo')} className="h-32 rounded-md object-cover" />
                )}
                <ClaimFacts claim={claim} />
                <div className="flex flex-wrap gap-2">
                  <RegistryActionButton action={actions.edit} record={record} runContext={context} access={access} className="min-h-11" />
                  <RegistryActionButton action={actions.refund} record={record} runContext={context} access={access} className="min-h-11" />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {selected && dialog?.kind === 'edit' && <ClaimEditDialog claim={selected} onClose={() => setDialog(null)} />}
      {selected && dialog?.kind === 'refund' && <ClaimRefundDialog claim={selected} onClose={() => setDialog(null)} />}
    </div>
  )
}
