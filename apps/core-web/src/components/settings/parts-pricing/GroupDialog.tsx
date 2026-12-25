import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'

import { useBrands } from '@/api/brands'
import { usePartGroups, usePartsPriceLists, useSavePartsPriceGroup, type PartsPriceGroup } from '@/api/parts-pricing'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import { PreviewBox } from './PreviewBox'
import { RuleFields } from './RuleFields'
import { emptyRule, moveRule, rulesToPayload, ruleToForm, type RuleForm } from './rule-form'

/** Create or edit one price group with its ordered rules; the first matching rule wins. */
export function GroupDialog({ group, onClose }: { group: PartsPriceGroup | null; onClose: () => void }) {
  const { t } = useTranslation('settings')
  const save = useSavePartsPriceGroup()
  const [code, setCode] = React.useState(group?.code ?? '')
  const [name, setName] = React.useState(group?.name ?? '')
  const [isDefault, setIsDefault] = React.useState(group?.is_default ?? false)
  const [rules, setRules] = React.useState<RuleForm[]>(() => (group?.rules ?? []).map(ruleToForm))
  const nextKey = React.useRef(0)
  const reasonId = React.useId()
  const choices = {
    brands: useBrands().data ?? [],
    partGroups: usePartGroups().data ?? [],
    priceLists: usePartsPriceLists().data ?? [],
  }
  const payload = rulesToPayload(rules)
  const missing = !code.trim() || !name.trim()
  const reason = missing ? t('partsPricing.group.missing') : payload ? null : t('partsPricing.group.ruleIncomplete')

  const submit = async () => {
    if (!payload || missing) return
    try {
      await save.mutateAsync({
        id: group?.id,
        data: { code: code.trim(), name: name.trim(), is_default: isDefault, rules: payload },
      })
      toast.success(t('partsPricing.group.saved'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('partsPricing.group.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent fullScreenOnPhone className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{group ? t('partsPricing.group.editTitle') : t('partsPricing.group.addTitle')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="parts-price-group-code">{t('partsPricing.code')} *</Label>
              <Input id="parts-price-group-code" aria-required value={code} maxLength={40} onChange={(event) => setCode(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="parts-price-group-name">{t('partsPricing.name')} *</Label>
              <Input id="parts-price-group-name" aria-required value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
            </div>
          </div>
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox id="parts-price-group-default" checked={isDefault} onCheckedChange={(checked) => setIsDefault(checked === true)} />
            <Label htmlFor="parts-price-group-default">{t('partsPricing.group.default')}</Label>
          </div>
          {rules.map((rule, index) => (
            <RuleFields
              key={rule.key}
              rule={rule}
              position={index + 1}
              choices={choices}
              onChange={(patch) => setRules(rules.map((item) => (item.key === rule.key ? { ...item, ...patch } : item)))}
              onMove={(step) => setRules(moveRule(rules, index, step))}
              onRemove={() => setRules(rules.filter((item) => item.key !== rule.key))}
            />
          ))}
          <Button
            type="button"
            variant="outline"
            className="min-h-11 sm:min-h-9"
            onClick={() => setRules([...rules, emptyRule(`new-${(nextKey.current += 1)}`)])}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden />
            {t('partsPricing.group.addRule')}
          </Button>
          {group ? <PreviewBox groupId={group.id} /> : null}
        </div>
        <DialogFooter className="max-sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('partsPricing.cancel')}
          </Button>
          <div>
            <Button
              type="button"
              className="w-full"
              disabled={reason !== null || save.isPending}
              aria-describedby={reason ? reasonId : undefined}
              onClick={() => void submit()}
            >
              {t('partsPricing.save')}
            </Button>
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
