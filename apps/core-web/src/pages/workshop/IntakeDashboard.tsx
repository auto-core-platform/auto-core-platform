import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { IntakeWriteGate } from './IntakeWriteGate'
import { IntakeSearchResults } from './IntakeSearchResults'
import { IntakeNoResults } from './IntakeNoResults'
import { IntakeTodayList } from './IntakeTodayList'
import { useIntakeDashboardPrefill } from './use-intake-dashboard-prefill'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useWorkshopSearch } from '@/api/workshop'
import { QuickRegisterDialog } from '@/components/workshop/QuickRegisterDialog'
import { StartServiceDialog } from '@/components/workshop/StartServiceDialog'
import { Plus } from 'lucide-react'
import { PAGE_HEADER_ROW } from '@/lib/page-header'

export function IntakeDashboard() {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const canRegister = can(access, 'workshop.order.register')
  const canCreateOrder = can(access, 'workshop.order.create')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(timer)
  }, [search])

  const { data, isLoading } = useWorkshopSearch(debouncedSearch)
  const [isRegisterOpen, setIsRegisterOpen] = useState(false)
  const [registerCustomer, setRegisterCustomer] = useState<{ id: string, name: string } | undefined>(undefined)
  const [selectedVehicle, setSelectedVehicle] = useState<{ id: string, description: string, customerId: string } | null>(null)

  const openRegister = (customer?: { id: string, name: string }) => {
    setRegisterCustomer(customer)
    setIsRegisterOpen(true)
  }

  useIntakeDashboardPrefill({ search, selectedVehicle, setSearch, setSelectedVehicle })

  return (
    <div className="space-y-6">
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('intakeDashboard.title')}</h1>
        </div>
        <IntakeWriteGate allowed={canRegister}>
          <Button data-action-id={ENTITY_ACTION_IDS.vehicleCreate} onClick={() => openRegister()}>
            <Plus className="mr-2 h-4 w-4" /> {t('intakeDashboard.quickRegister')}
          </Button>
        </IntakeWriteGate>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('intakeDashboard.searchTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4">
            <Input
              placeholder={t('intakeDashboard.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-md"
            />
            {isLoading && <span className="flex items-center text-sm text-muted-foreground">{t('intakeDashboard.searching')}</span>}
          </div>
        </CardContent>
      </Card>

      <IntakeTodayList search={debouncedSearch} />

      {data && (
        <IntakeSearchResults
          results={data.data}
          canRegister={canRegister}
          canCreateOrder={canCreateOrder}
          onAddVehicle={openRegister}
          onService={setSelectedVehicle}
        />
      )}

      <IntakeNoResults
        visible={Boolean(data) && debouncedSearch.length >= 2 && !isLoading && data?.data.vehicles.length === 0 && data.data.customers.length === 0}
        canRegister={canRegister}
        onRegister={() => openRegister()}
      />

      <QuickRegisterDialog
        open={isRegisterOpen}
        onOpenChange={setIsRegisterOpen}
        customer={registerCustomer}
        searchTerm={search}
        onUseExistingVehicle={setSelectedVehicle}
        onRegistered={({ plate, ...vehicle }) => {
          if (plate) setSearch(plate)
          setSelectedVehicle(vehicle)
        }}
      />

      {selectedVehicle && (
        <StartServiceDialog
          open={!!selectedVehicle}
          onOpenChange={(open) => !open && setSelectedVehicle(null)}
          customerId={selectedVehicle.customerId}
          vehicleId={selectedVehicle.id}
          vehicleDescription={selectedVehicle.description}
          offerCheckIn
        />
      )}
    </div>
  )
}
