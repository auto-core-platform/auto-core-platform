import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFinanceSettings } from '@/api/useFinance'
import { DunningNoticeList } from '@/components/finance/dunning/notice-list'
import { ProposalPanel } from '@/components/finance/dunning/proposal-panel'
import { PageHeader } from '@/components/layout/PageHeader'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ensureNamespaceLoaded } from '@/lib/i18n'

export default function DunningPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const [picked, setPicked] = useState<string>()
  const settings = useFinanceSettings()
  const entities = settings.data?.legal_entities ?? []
  const legalEntityId = picked ?? settings.data?.legal_entity_id ?? ''

  return (
    <div className='space-y-4 pb-20 sm:pb-0'>
      <PageHeader className='mb-0' title={t('dunning.title')} />
      {entities.length > 1 ? (
        <div className='max-w-sm space-y-1'>
          <Label htmlFor='dunning-entity'>{t('dunning.legalEntity')}</Label>
          <Select value={legalEntityId} onValueChange={setPicked}>
            <SelectTrigger id='dunning-entity' className='min-h-11 w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {entities.map((entity) => (
                <SelectItem key={entity.id} value={entity.id}>
                  {entity.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {settings.isError ? (
        <p role='alert' className='text-sm'>
          {t('dunning.proposal.loadFailed')}
        </p>
      ) : null}
      <Tabs defaultValue='proposal'>
        <TabsList>
          <TabsTrigger value='proposal' className='min-h-11'>
            {t('dunning.tabs.proposal')}
          </TabsTrigger>
          <TabsTrigger value='notices' className='min-h-11'>
            {t('dunning.tabs.notices')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value='proposal' forceMount className='data-[state=inactive]:hidden'>
          <ProposalPanel key={legalEntityId} legalEntityId={legalEntityId} />
        </TabsContent>
        <TabsContent value='notices'>
          <DunningNoticeList />
        </TabsContent>
      </Tabs>
    </div>
  )
}
