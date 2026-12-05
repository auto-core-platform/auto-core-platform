import { useState } from 'react'
import { PackagePlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAddTaskPackage, useApplicableLaborPackages } from '@/api/labor-packages'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'

/** Adds the lines of a labor package (valid today for the order vehicle) to one task. */
export function TaskPackagePicker({
  workshopOrderId,
  taskId,
  vehicleId,
  disabled,
}: {
  workshopOrderId: string
  taskId: string
  vehicleId: string | null | undefined
  disabled: boolean
}) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const packages = useApplicableLaborPackages(vehicleId ?? undefined, open)
  const addPackage = useAddTaskPackage(workshopOrderId, taskId)
  if (disabled || !vehicleId) return null

  const choose = async (packageId: string) => {
    try {
      await addPackage.mutateAsync(packageId)
      toast.success(t('taskPackage.added'))
      setOpen(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('taskPackage.addFailed')))
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11" data-testid={`task-package-trigger-${taskId}`}>
          <PackagePlus className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('taskPackage.add')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <Command>
          <CommandInput placeholder={t('taskPackage.search')} />
          <CommandList>
            <CommandEmpty>{packages.isLoading ? t('taskPackage.loading') : t('taskPackage.empty')}</CommandEmpty>
            <CommandGroup>
              {(packages.data?.items ?? []).map((item) => (
                <CommandItem
                  key={item.package_id}
                  value={`${item.code} ${item.name}`}
                  className="min-h-11"
                  disabled={addPackage.isPending}
                  onSelect={() => void choose(item.package_id)}
                >
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">{item.code}</span> {item.name}
                  </span>
                  {item.fixed_price_net ? (
                    <span className="ml-2 tabular-nums text-muted-foreground">
                      {formatCurrency(Number(item.fixed_price_net))}
                    </span>
                  ) : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
