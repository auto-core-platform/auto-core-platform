import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useLegalEntities } from '@/api/site-admin'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useAssignPurchaseInvoiceLegalEntity } from '@/api/usePurchaseInvoices'
import { i18n } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { setLegalEntityChoice, useLegalEntityChoice } from '../legal-entity-choice'

function LegalEntitySelect({
  value,
  onChange,
  disabled,
  minEntities = 2,
}: {
  value: string
  onChange: (legalEntityId: string) => void
  disabled?: boolean
  /** A bill without entity needs the select with a single active entity too: the server may have left it open. */
  minEntities?: number
}) {
  const { t } = useTranslation('finance')
  const { data: legalEntities = [] } = useLegalEntities()
  const active = legalEntities.filter((entity) => entity.is_active !== false)
  if (active.length < minEntities) return null
  return (
    <div className="space-y-2 max-w-md">
      <Label htmlFor="purchase-bill-legal-entity">{t('purchaseBills.form.legalEntity')}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id="purchase-bill-legal-entity" className="max-md:min-h-11">
          <SelectValue placeholder={t(value ? 'purchaseBills.form.legalEntityNone' : 'purchaseBills.form.legalEntityChoose')} />
        </SelectTrigger>
        <SelectContent>
          {active.map((entity) => (
            <SelectItem key={entity.id} value={entity.id}>
              {entity.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** Legal entity of a new bill (AUT-2882): preset from the active site, shown only with several entities. */
export function PurchaseBillLegalEntityField() {
  const choice = useLegalEntityChoice()
  const activeSiteId = useAuthSession().data?.activeSiteId
  const { data: sites = [] } = useMySites()
  const siteEntityId = sites.find((site) => site.id === activeSiteId)?.legalEntityId ?? ''
  useEffect(() => {
    if (!choice && siteEntityId) setLegalEntityChoice(siteEntityId)
  }, [choice, siteEntityId])
  return <LegalEntitySelect value={choice} onChange={setLegalEntityChoice} />
}

/** Legal entity of a saved bill, also after posting: saves at once (AUT-2882). */
export function PurchaseBillLegalEntityAssign({ invoiceId, legalEntityId }: { invoiceId: string; legalEntityId: string | null }) {
  const { t } = useTranslation('finance')
  const assign = useAssignPurchaseInvoiceLegalEntity()
  return (
    <LegalEntitySelect
      value={legalEntityId ?? ''}
      minEntities={legalEntityId ? 2 : 1}
      disabled={assign.isPending}
      onChange={(next) =>
        assign.mutate(
          { id: invoiceId, legalEntityId: next },
          {
            onSuccess: () => toast.success(t('purchaseBills.form.legalEntitySaved')),
            onError: (error) => toast.error(getErrorMessage(error, i18n.t('common:apiErrors.purchaseInvoices.assignLegalEntityFailed'))),
          },
        )
      }
    />
  )
}
