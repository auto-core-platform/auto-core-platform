import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AccountingExportBlockerCode } from '@/api/useAccountingExportReadiness'
import { can } from '@/access/access'
import { NOVA_ACCOUNT_FIELD_ID, PASS_THROUGH_ACCOUNT_FIELD_ID, ROUNDING_ACCOUNT_FIELD_ID } from '@/components/settings/rounding-account-anchor'
import { useAccess } from '@/access/use-access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Profile and mapping forms need legal_entity.accounting_profile.update; other roles get no link to them. */
export function useCanOpenExportProfile(): boolean {
  return can(useAccess(), 'legal_entity.accounting_profile.update')
}

type BlockerTarget = 'settings' | 'document' | 'none'

/** Where a blocker is fixed: configuration reasons in the export profile, document reasons at the document; the profile-country mismatch already has its link in the page notice. */
const BLOCKER_TARGETS: Record<AccountingExportBlockerCode, BlockerTarget> = {
  LEGACY_DOCUMENT_UNSUPPORTED: 'none',
  UNSUPPORTED_EXPORT_TAX_MODE: 'settings',
  UNSUPPORTED_EXPORT_COUNTRY: 'settings',
  EXPORT_PROFILE_COUNTRY_MISMATCH: 'none',
  ACCOUNTING_MAPPING_INCOMPLETE: 'settings',
  ROUNDING_ACCOUNT_MISSING: 'settings',
  PASS_THROUGH_ACCOUNT_MISSING: 'settings',
  NOVA_ACCOUNT_MISSING: 'settings',
  MISSING_OWNERSHIP_EVIDENCE: 'document',
  CANCELLED_DOCUMENT: 'none',
  INACTIVE_SITE_BLOCKED: 'document',
  MISSING_CREDITOR_ACCOUNT: 'document',
  MISSING_LEGAL_ENTITY: 'document',
  PURCHASE_NUMBER_UNWRITABLE: 'document',
  EXPORT_AMOUNT_UNWRITABLE: 'document',
  PURCHASE_PROFILE_UNSUPPORTED: 'settings',
  PURCHASE_TAX_RATE_UNSUPPORTED: 'settings',
  PURCHASE_EXPORT_TAX_KEY_MISSING: 'settings',
  PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING: 'settings',
  TRADE_IN_ACCOUNT_MISSING: 'settings',
  PURCHASE_RATED_LINE_NOT_EXPORTABLE: 'document',
  VEHICLE_PURCHASE_NOT_LINKED: 'document',
  VEHICLE_STOCK_ACCOUNT_MISSING: 'settings',
  VEHICLE_SELLER_ACCOUNT_MISSING: 'settings',
  VEHICLE_WORK_ACCOUNT_MISSING: 'settings',
  VEHICLE_EXTERNAL_COST_ACCOUNT_MISSING: 'settings',
  VEHICLE_COST_OF_SALE_ACCOUNT_MISSING: 'settings',
  CUSTOMER_PAYMENT_SOURCE_MISSING: 'settings',
  CUSTOMER_PAYMENT_ACCOUNT_MISSING: 'settings',
  CUSTOMER_OFFSET_ACCOUNT_MISSING: 'settings',
}

const PROFILE_FIELD_BY_CODE: Partial<Record<AccountingExportBlockerCode, string>> = {
  ROUNDING_ACCOUNT_MISSING: ROUNDING_ACCOUNT_FIELD_ID,
  PASS_THROUGH_ACCOUNT_MISSING: PASS_THROUGH_ACCOUNT_FIELD_ID,
  NOVA_ACCOUNT_MISSING: NOVA_ACCOUNT_FIELD_ID,
}

const settingsHref = (legalEntityId: string, code: AccountingExportBlockerCode) =>
  `${APP_ROUTE_PATHS.settings}/finance?subtab=accounting-export&legalEntityId=${encodeURIComponent(legalEntityId)}` +
  (PROFILE_FIELD_BY_CODE[code] ? `#${PROFILE_FIELD_BY_CODE[code]}` : '')

/** "What to do?" text per blocker code (literal keys, so the i18n check sees every one). */
export function useWhatToDoTexts(): Record<AccountingExportBlockerCode, string> {
  const { t } = useTranslation('finance')
  const canOpenProfile = useCanOpenExportProfile()
  // Memoized: a new object per render rebuilds the table cells and closes an open "What to do?".
  return useMemo(() => {
    const texts: Record<AccountingExportBlockerCode, string> = {
      LEGACY_DOCUMENT_UNSUPPORTED: t('accountingExportReadiness.whatToDo.LEGACY_DOCUMENT_UNSUPPORTED'),
      UNSUPPORTED_EXPORT_TAX_MODE: t('accountingExportReadiness.whatToDo.UNSUPPORTED_EXPORT_TAX_MODE'),
      EXPORT_PROFILE_COUNTRY_MISMATCH: t('accountingExportReadiness.whatToDo.EXPORT_PROFILE_COUNTRY_MISMATCH'),
      UNSUPPORTED_EXPORT_COUNTRY: t('accountingExportReadiness.whatToDo.UNSUPPORTED_EXPORT_COUNTRY'),
      ACCOUNTING_MAPPING_INCOMPLETE: t('accountingExportReadiness.whatToDo.ACCOUNTING_MAPPING_INCOMPLETE'),
      ROUNDING_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.ROUNDING_ACCOUNT_MISSING'),
      PASS_THROUGH_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.PASS_THROUGH_ACCOUNT_MISSING'),
      NOVA_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.NOVA_ACCOUNT_MISSING'),
      MISSING_OWNERSHIP_EVIDENCE: t('accountingExportReadiness.whatToDo.MISSING_OWNERSHIP_EVIDENCE'),
      CANCELLED_DOCUMENT: t('accountingExportReadiness.whatToDo.CANCELLED_DOCUMENT'),
      INACTIVE_SITE_BLOCKED: t('accountingExportReadiness.whatToDo.INACTIVE_SITE_BLOCKED'),
      MISSING_CREDITOR_ACCOUNT: t('accountingExportReadiness.whatToDo.MISSING_CREDITOR_ACCOUNT'),
      MISSING_LEGAL_ENTITY: t('accountingExportReadiness.whatToDo.MISSING_LEGAL_ENTITY'),
      PURCHASE_NUMBER_UNWRITABLE: t('accountingExportReadiness.whatToDo.PURCHASE_NUMBER_UNWRITABLE'),
      EXPORT_AMOUNT_UNWRITABLE: t('accountingExportReadiness.whatToDo.EXPORT_AMOUNT_UNWRITABLE'),
      PURCHASE_PROFILE_UNSUPPORTED: t('accountingExportReadiness.whatToDo.PURCHASE_PROFILE_UNSUPPORTED'),
      PURCHASE_TAX_RATE_UNSUPPORTED: t('accountingExportReadiness.whatToDo.PURCHASE_TAX_RATE_UNSUPPORTED'),
      PURCHASE_EXPORT_TAX_KEY_MISSING: t('accountingExportReadiness.whatToDo.PURCHASE_EXPORT_TAX_KEY_MISSING'),
      PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING'),
      TRADE_IN_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.TRADE_IN_ACCOUNT_MISSING'),
      PURCHASE_RATED_LINE_NOT_EXPORTABLE: t('accountingExportReadiness.whatToDo.PURCHASE_RATED_LINE_NOT_EXPORTABLE'),
      VEHICLE_PURCHASE_NOT_LINKED: t('accountingExportReadiness.whatToDo.VEHICLE_PURCHASE_NOT_LINKED'),
      VEHICLE_STOCK_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.VEHICLE_STOCK_ACCOUNT_MISSING'),
      VEHICLE_SELLER_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.VEHICLE_SELLER_ACCOUNT_MISSING'),
      VEHICLE_WORK_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.VEHICLE_WORK_ACCOUNT_MISSING'),
      VEHICLE_EXTERNAL_COST_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.VEHICLE_EXTERNAL_COST_ACCOUNT_MISSING'),
      VEHICLE_COST_OF_SALE_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.VEHICLE_COST_OF_SALE_ACCOUNT_MISSING'),
      CUSTOMER_PAYMENT_SOURCE_MISSING: t('accountingExportReadiness.whatToDo.CUSTOMER_PAYMENT_SOURCE_MISSING'),
      CUSTOMER_PAYMENT_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.CUSTOMER_PAYMENT_ACCOUNT_MISSING'),
      CUSTOMER_OFFSET_ACCOUNT_MISSING: t('accountingExportReadiness.whatToDo.CUSTOMER_OFFSET_ACCOUNT_MISSING'),
    }
    return canOpenProfile ? texts : withProfileOwner(texts, t('accountingExportReadiness.profileOwnerHint'))
  }, [t, canOpenProfile])
}

/** Without the profile right, reasons fixed in the profile also name who can do it (AUT-2891). */
function withProfileOwner(
  texts: Record<AccountingExportBlockerCode, string>,
  hint: string,
): Record<AccountingExportBlockerCode, string> {
  const entries = Object.entries(texts) as Array<[AccountingExportBlockerCode, string]>
  return Object.fromEntries(
    entries.map(([code, text]) => {
      const inProfile = BLOCKER_TARGETS[code] === 'settings' || code === 'EXPORT_PROFILE_COUNTRY_MISMATCH'
      return [code, inProfile ? `${text} ${hint}` : text]
    }),
  ) as Record<AccountingExportBlockerCode, string>
}

/** Link to the place that fixes the blocker; nothing for reasons that need no action. */
export function BlockerActionLink({
  code,
  documentHref,
  legalEntityId,
}: {
  code: AccountingExportBlockerCode
  documentHref: string
  legalEntityId: string
}) {
  const { t } = useTranslation('finance')
  const canOpenProfile = useCanOpenExportProfile()
  const target = BLOCKER_TARGETS[code]
  if (target === 'none' || (target === 'settings' && !canOpenProfile)) return null
  return (
    <Link
      to={target === 'settings' ? settingsHref(legalEntityId, code) : documentHref}
      onClick={(event) => event.stopPropagation()}
      className="inline-flex min-h-11 items-center text-xs font-medium underline underline-offset-2 sm:min-h-0 sm:pointer-coarse:min-h-11"
    >
      {target === 'settings'
        ? t('accountingExportReadiness.actionSettings')
        : t('accountingExportReadiness.actionDocument')}
    </Link>
  )
}
