import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Plus } from 'lucide-react'

import { useCreateNamedCode } from '@/api/parts-pricing'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'

/** A short code list (part groups, price lists) with one line to add an entry. */
export function NamedCodeCard({
  resource,
  title,
  rows,
  canEdit,
}: {
  resource: 'parts-groups' | 'parts-price-lists'
  title: string
  rows: { id: string; label: string; detail?: string }[]
  canEdit: boolean
}) {
  const { t } = useTranslation('settings')
  const create = useCreateNamedCode(resource)
  const [code, setCode] = React.useState('')
  const [name, setName] = React.useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!code.trim() || !name.trim()) return
    try {
      await create.mutateAsync({ code: code.trim(), name: name.trim() })
      setCode('')
      setName('')
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('partsPricing.group.saveFailed')))
    }
  }

  return (
    <Card data-testid={`${resource}-card`}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('partsPricing.noEntries')}</p> : null}
        <ul className="divide-y">
          {rows.map((row) => (
            <li key={row.id} className="py-2 text-sm">
              <span className="font-medium">{row.label}</span>
              {row.detail ? <span className="block text-muted-foreground">{row.detail}</span> : null}
            </li>
          ))}
        </ul>
        {canEdit ? (
          <form className="flex flex-wrap gap-2" onSubmit={(event) => void submit(event)}>
            <Input aria-label={`${title}: ${t('partsPricing.code')}`} placeholder={t('partsPricing.code')} value={code} maxLength={40} className="h-11 w-32 sm:h-9" onChange={(event) => setCode(event.target.value)} />
            <Input aria-label={`${title}: ${t('partsPricing.name')}`} placeholder={t('partsPricing.name')} value={name} maxLength={120} className="h-11 min-w-40 flex-1 sm:h-9" onChange={(event) => setName(event.target.value)} />
            <Button type="submit" variant="outline" className="min-h-11 sm:min-h-9" disabled={create.isPending}>
              <Plus className="mr-1 h-4 w-4" aria-hidden />
              {t('partsPricing.add')}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  )
}
