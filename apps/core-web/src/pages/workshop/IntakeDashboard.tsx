import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { IntakeWriteGate } from './IntakeWriteGate'
import { IntakeActiveOrderLine, IntakeVehicleAction } from './IntakeVehicleOrder'
import { useIntakeDashboardPrefill } from './use-intake-dashboard-prefill'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useWorkshopSearch } from '@/api/workshop'
import { QuickRegisterDialog } from '@/components/workshop/QuickRegisterDialog'
import { StartServiceDialog } from '@/components/workshop/StartServiceDialog'
import { Plus } from 'lucide-react'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { IntakeTodayList } from './IntakeTodayList'
import { Empty, EmptyContent, EmptyDescription } from '@/components/ui/empty'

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
  const [selectedVehicle, setSelectedVehicle] = useState<{ id: string, description: string, customerId: string } | null>(null)

  useIntakeDashboardPrefill({ search, selectedVehicle, setSearch, setSelectedVehicle })

  return (
    <div className="space-y-6">
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t('intakeDashboard.title')}</h1>
        </div>
        <IntakeWriteGate allowed={canRegister}>
          <Button onClick={() => setIsRegisterOpen(true)}>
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
        <div className="grid gap-6 md:grid-cols-2">
          {data.data.vehicles.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-lg font-semibold">{t('intakeDashboard.vehicles')}</h2>
              {data.data.vehicles.map(vehicle => (
                <Card key={vehicle.id} className="hover:bg-muted/50 transition-colors">
                  <CardContent className="p-4 flex flex-wrap justify-between items-center gap-2">
                    <div className="min-w-0">
                      <div className="font-bold">{formatVehicleLabel(vehicle)}</div>
                      <div className="text-sm text-muted-foreground">
                        {t('intakeDashboard.vehicleMeta', { vin: vehicle.vin, plate: vehicle.plate })}
                      </div>
                      <IntakeActiveOrderLine order={vehicle.active_order} />
                      {vehicle.customer && (
                        <div className="text-sm mt-1">
                          {t('intakeDashboard.owner', { name: `${vehicle.customer.first_name} ${vehicle.customer.last_name}` })}
                        </div>
                      )}
                    </div>
                    <IntakeVehicleAction
                      order={vehicle.active_order}
                      canCreateOrder={canCreateOrder}
                      disabled={!vehicle.customer}
                      idleLabel={t('intakeDashboard.startService')}
                      onStart={() => vehicle.customer && setSelectedVehicle({
                        id: vehicle.id,
                        description: `${formatVehicleLabel(vehicle)}`,
                        customerId: vehicle.customer.id
                      })}
                    />
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {data.data.customers.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-lg font-semibold">{t('intakeDashboard.customers')}</h2>
              {data.data.customers.map(customer => (
                <Card key={customer.id} className="hover:bg-muted/50 transition-colors">
                  <CardContent className="p-4">
                    <div className="font-bold">{customer.first_name} {customer.last_name}</div>
                    <div className="text-sm text-muted-foreground">{customer.email}</div>
                    {customer.vehicles && customer.vehicles.length > 0 && (
                      <div className="mt-2 pl-2 border-l-2 space-y-2">
                        <div className="text-sm font-medium">{t('intakeDashboard.vehiclesLabel')}</div>
                        {customer.vehicles.map(v => (
                          <div key={v.id} className="text-sm flex flex-wrap justify-between items-center gap-2 bg-card p-2 rounded border">
                            <div className="min-w-0">
                              <span>{v.make} {v.model} ({v.plate})</span>
                              <IntakeActiveOrderLine order={v.active_order} />
                            </div>
                            <IntakeVehicleAction
                              order={v.active_order}
                              canCreateOrder={canCreateOrder}
                              idleLabel={t('intakeDashboard.service')}
                              variant="outline"
                              className="h-7"
                              onStart={() => setSelectedVehicle({
                                id: v.id,
                                description: `${v.make} ${v.model}`,
                                customerId: customer.id
                              })}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {data && debouncedSearch.length >= 2 && data.data.vehicles.length === 0 && data.data.customers.length === 0 && !isLoading && (
        <Empty className="border">
          <EmptyDescription>{t('intakeDashboard.noResults')}</EmptyDescription>
          <IntakeWriteGate allowed={canRegister}>
            <EmptyContent>
              <Button variant="outline" className="max-md:min-h-11" onClick={() => setIsRegisterOpen(true)}>{t('intakeDashboard.registerNew')}</Button>
            </EmptyContent>
          </IntakeWriteGate>
        </Empty>
      )}

      <QuickRegisterDialog
        open={isRegisterOpen}
        onOpenChange={setIsRegisterOpen}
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
        />
      )}
    </div>
  )
}
