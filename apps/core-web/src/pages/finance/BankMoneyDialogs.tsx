import { ListFilter } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import type { BankTransactionItem } from '@/api/useBankReconciliation'
import { BankCustomerMoneyDialog } from '@/components/finance/bank-customer-money-dialog'
import { BankIgnoreRulesDialog } from '@/components/finance/bank-ignore-rules-dialog'
import { BankSupplierBonusDialog } from '@/components/finance/bank-supplier-bonus-dialog'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

import type { useBankMoneyDialogs } from './useBankMoneyDialogs'

export function BankIgnoreRulesButton({ canManage, onOpen }: { canManage: boolean; onOpen: () => void }) {
  const { t } = useTranslation('finance')
  if (!canManage) return null
  return (
    <Button
      variant="outline"
      className="max-lg:min-h-11"
      data-action-id={ENTITY_ACTION_IDS.bankTransactionIgnoreRules}
      onClick={onOpen}
    >
      <ListFilter className="mr-2 h-4 w-4" aria-hidden="true" />
      {t('bankReconciliation.rules.open')}
    </Button>
  )
}

export function BankMoneyDialogs({
  transaction,
  money,
}: {
  transaction: BankTransactionItem | null
  money: ReturnType<typeof useBankMoneyDialogs>
}) {
  return (
    <>
      <BankCustomerMoneyDialog transaction={transaction} open={money.customerMoneyOpen} onOpenChange={money.setOpen} />
      <BankSupplierBonusDialog transaction={transaction} open={money.supplierBonusOpen} onOpenChange={money.setOpen} />
      <BankIgnoreRulesDialog open={money.rulesOpen} onOpenChange={money.setRulesOpen} />
    </>
  )
}
