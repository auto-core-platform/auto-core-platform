import { useTranslation } from 'react-i18next'
import { InfoHint } from '@/components/ui/info-hint'

/** Marks the RZL file as ACP's own draft layout (not RZL's official import) and explains its columns. */
export function RzlDraftFormatNotice({ testId = 'rzl-draft-format-notice' }: { testId?: string }) {
  const { t } = useTranslation('settings')
  const columns = [
    t('legalEntities.profile.rzl.draft.columns.recordType'),
    t('legalEntities.profile.rzl.draft.columns.bookingType'),
    t('legalEntities.profile.rzl.draft.columns.documentDate'),
    t('legalEntities.profile.rzl.draft.columns.documentNumber'),
    t('legalEntities.profile.rzl.draft.columns.debitCredit'),
    t('legalEntities.profile.rzl.draft.columns.amount'),
    t('legalEntities.profile.rzl.draft.columns.account'),
    t('legalEntities.profile.rzl.draft.columns.counterAccount'),
    t('legalEntities.profile.rzl.draft.columns.taxCode'),
    t('legalEntities.profile.rzl.draft.columns.bookingText'),
    t('legalEntities.profile.rzl.draft.columns.openItemNumber'),
    t('legalEntities.profile.rzl.draft.columns.openItemMode'),
    t('legalEntities.profile.rzl.draft.columns.costCenter'),
  ]
  return (
    <div className="flex items-center gap-1.5" data-testid={testId}>
      <p className="text-sm font-medium text-warning">{t('legalEntities.profile.rzl.draft.text')}</p>
      <InfoHint label={t('legalEntities.profile.rzl.draft.columnsAria')} contentClassName="max-w-sm">
        <p className="font-medium">{t('legalEntities.profile.rzl.draft.columnsTitle')}</p>
        <ul className="mt-1 space-y-0.5">
          {columns.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      </InfoHint>
    </div>
  )
}
