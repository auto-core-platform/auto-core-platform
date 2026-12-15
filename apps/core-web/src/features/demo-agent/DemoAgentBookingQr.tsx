import * as React from 'react'
import QRCode from 'qrcode'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DEMO_OTP_CODE } from './demo-agent-booking'

type DemoAgentBookingQrProps = {
  url: string
  onClose: () => void
}

/** Large QR code of the public booking page, so the audience can book a slot with their phones. */
export function DemoAgentBookingQr({ url, onClose }: DemoAgentBookingQrProps) {
  const { t } = useTranslation('common')
  const [dataUrl, setDataUrl] = React.useState<string | null>(null)

  React.useEffect(() => {
    let active = true
    void QRCode.toDataURL(url, { width: 640, margin: 1 }).then((value) => {
      if (active) setDataUrl(value)
    })
    return () => {
      active = false
    }
  }, [url])

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={t('demoAgent.bookingQr.title')}
      data-tour="booking-qr"
      className="fixed inset-0 z-40 flex items-center justify-center bg-background/80 p-6 backdrop-blur print:hidden"
    >
      <div className="relative flex max-w-xl flex-col items-center gap-4 rounded-xl border bg-background p-8 text-center shadow-2xl">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute top-2 right-2 size-9"
          aria-label={t('demoAgent.bookingQr.close')}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
        <h2 className="text-2xl font-semibold">{t('demoAgent.bookingQr.title')}</h2>
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={t('demoAgent.bookingQr.alt')}
            className="size-[min(60vh,28rem)] rounded-md bg-white p-2"
          />
        ) : (
          <div className="size-[min(60vh,28rem)] animate-pulse rounded-md bg-muted" />
        )}
        <p className="break-all font-mono text-sm text-muted-foreground">{url}</p>
        <p className="text-lg">{t('demoAgent.bookingQr.code', { code: DEMO_OTP_CODE })}</p>
      </div>
    </div>
  )
}
