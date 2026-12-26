import { useEffect, useState } from 'react'
import type { Control } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Customer } from '@/api/types'
import { useAuthSession } from '@/api/auth-session'
import { useUpdateCustomer } from '@/api/customers'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { canEditCustomerBlock } from '@/access/legacy-roles'
import { getErrorMessage } from '@/lib/error-utils'
import { toastCustomerSaved } from './customer-values'
import { CustomerBlockBadge, type CustomerBlockLevelValue } from './CustomerBlockBadge'

export function CustomerBlockEditorSection({
  customerId,
  blockLevel,
  blockReason,
}: {
  customerId: string
  blockLevel?: CustomerBlockLevelValue
  blockReason?: string | null
}) {
  const { t } = useTranslation('customers')
  const role = useAuthSession().data?.activeRole
  const canEdit = canEditCustomerBlock(role)
  const updateCustomer = useUpdateCustomer()
  const [level, setLevel] = useState<CustomerBlockLevelValue>(blockLevel ?? 'NONE')
  const [reason, setReason] = useState(blockReason ?? '')

  useEffect(() => {
    setLevel(blockLevel ?? 'NONE')
    setReason(blockReason ?? '')
  }, [blockLevel, blockReason])

  if (!canEdit && (!blockLevel || blockLevel === 'NONE')) {
    return null
  }

  const handleSave = async () => {
    try {
      const result = await updateCustomer.mutateAsync({
        id: customerId,
        data: {
          block_level: level,
          block_reason: level === 'NONE' ? null : reason.trim() || null,
        },
        seen: { block_level: blockLevel ?? 'NONE', block_reason: blockReason ?? null },
      })
      toastCustomerSaved(result, t('detail.updated'), t('conflict.kept'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('detail.updateFailed')))
    }
  }

  return (
    <div className="pt-2 border-t space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{t('block.label')}</span>
        <CustomerBlockBadge blockLevel={blockLevel} blockReason={blockReason} />
      </div>
      {canEdit ? (
        <div className="space-y-2">
          <Select value={level} onValueChange={(v) => setLevel(v as CustomerBlockLevelValue)}>
            <SelectTrigger aria-label={t('block.label')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="NONE">{t('block.levels.NONE')}</SelectItem>
              <SelectItem value="INVOICING">{t('block.levels.INVOICING')}</SelectItem>
              <SelectItem value="ALL">{t('block.levels.ALL')}</SelectItem>
            </SelectContent>
          </Select>
          {level !== 'NONE' ? (
            <div className="space-y-1">
              <Label htmlFor="customer-block-reason" className="text-xs text-muted-foreground">
                {t('block.reasonLabel')}
              </Label>
              <Input
                id="customer-block-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('block.reasonPlaceholder')}
                maxLength={500}
              />
            </div>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleSave()}
            disabled={updateCustomer.isPending}
          >
            {t('block.save')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export function CustomerDialogBlockFields({
  control,
  blockLevel,
}: {
  control: Control<Partial<Customer>>
  blockLevel?: string
}) {
  const { t } = useTranslation('customers')
  return (
    <div className="space-y-4 border-t pt-4">
      <FormField
        control={control}
        name="block_level"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('block.label')}</FormLabel>
            <Select onValueChange={field.onChange} value={field.value ?? 'NONE'}>
              <FormControl>
                <SelectTrigger aria-label={t('block.label')}>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                <SelectItem value="NONE">{t('block.levels.NONE')}</SelectItem>
                <SelectItem value="INVOICING">{t('block.levels.INVOICING')}</SelectItem>
                <SelectItem value="ALL">{t('block.levels.ALL')}</SelectItem>
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      {blockLevel && blockLevel !== 'NONE' ? (
        <FormField
          control={control}
          name="block_reason"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('block.reasonLabel')}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  value={field.value ?? ''}
                  placeholder={t('block.reasonPlaceholder')}
                  maxLength={500}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      ) : null}
    </div>
  )
}
