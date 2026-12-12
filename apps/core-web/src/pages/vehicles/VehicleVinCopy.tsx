import { Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

export function VehicleVinCopy({ vin }: { vin: string }) {
  const { t } = useTranslation('vehicles')

  const copyVin = async () => {
    try {
      await navigator.clipboard.writeText(vin)
      toast.success(t('detail.vinCopied'))
    } catch {
      toast.error(t('detail.vinCopyFailed'))
    }
  }

  return (
    <span className='inline-flex items-center gap-1'>
      <span>{t('detail.vinLabel', { vin })}</span>
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='h-8 w-8 max-sm:h-11 max-sm:w-11'
        aria-label={t('detail.copyVinAria')}
        onClick={() => void copyVin()}
      >
        <Copy className='h-4 w-4' />
      </Button>
    </span>
  )
}
