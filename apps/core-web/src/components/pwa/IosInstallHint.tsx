import { useEffect, useState } from 'react'
import { Share } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { rememberIosInstallHint, shouldShowIosInstallHint } from '@/pwa/ios-install-hint'

export function IosInstallHint() {
  const { t } = useTranslation('nav')
  const [open, setOpen] = useState(shouldShowIosInstallHint)

  // Shown once per device: remembered when it appears, so reloading with the sheet open does not bring it back.
  useEffect(() => {
    if (open) rememberIosInstallHint()
  }, [open])

  const dismiss = () => {
    rememberIosInstallHint()
    setOpen(false)
  }

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? setOpen(true) : dismiss())}>
      <SheetContent side="bottom">
        {/* Centered on a phone: as much room on the left as the close button takes on the right. */}
        <SheetHeader className="max-sm:pl-10">
          <SheetTitle>{t('install.iosTitle')}</SheetTitle>
          <SheetDescription>{t('install.iosIntro')}</SheetDescription>
        </SheetHeader>
        <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm">
          <li>
            <span className="inline-flex items-center gap-1.5">
              {t('install.iosStepShare')} <Share className="h-4 w-4" aria-hidden="true" />
            </span>
          </li>
          <li>{t('install.iosStepAdd')}</li>
          <li>{t('install.iosStepConfirm')}</li>
        </ol>
        <Button className="mt-6 min-h-11 w-full" onClick={dismiss}>
          {t('install.iosDismiss')}
        </Button>
      </SheetContent>
    </Sheet>
  )
}
