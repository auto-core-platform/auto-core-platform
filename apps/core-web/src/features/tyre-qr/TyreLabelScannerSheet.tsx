import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Flashlight, FlashlightOff } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { useCameraScan } from './use-camera-scan'
import { useTyreLabelOpen, type TyreLabelOpenState } from './use-tyre-label-open'

type Props = {
  /** Pasted label text to resolve at once; `null` starts the camera. */
  initialCode: string | null
  onClose: () => void
}

function ScanMessage({ state }: { state: TyreLabelOpenState }) {
  const { t } = useTranslation('inventory')
  if (state.kind === 'resolving') {
    return <p role="status" className="text-sm text-muted-foreground">{t('tyreStorage.scan.resolving')}</p>
  }
  if (state.kind !== 'error') return null
  return (
    <p role="alert" className="text-sm text-destructive">
      {t(`tyreStorage.scan.error.${state.reason}`)}
    </p>
  )
}

function SiteSwitchPrompt({
  siteName,
  isSwitching,
  onConfirm,
  onCancel,
}: {
  siteName: string
  isSwitching: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <div role="alertdialog" aria-label={t('tyreStorage.scan.switchSite.title')} className="space-y-3 rounded-md border p-4">
      <p className="font-medium">{t('tyreStorage.scan.switchSite.title')}</p>
      <p className="text-sm text-muted-foreground">{siteName}</p>
      <SheetFooter className="gap-2 sm:flex-row sm:space-x-0">
        <Button className="min-h-11" disabled={isSwitching} onClick={onConfirm}>
          {t('tyreStorage.scan.switchSite.confirm')}
        </Button>
        <Button variant="outline" className="min-h-11" disabled={isSwitching} onClick={onCancel}>
          {t('tyreStorage.scan.switchSite.cancel')}
        </Button>
      </SheetFooter>
    </div>
  )
}

function ManualCodeForm({ disabled, focusOnMount, onSubmit }: { disabled: boolean; focusOnMount: boolean; onSubmit: (text: string) => void }) {
  const { t } = useTranslation('inventory')
  const [value, setValue] = useState('')
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  // The sheet opens before its lazy content exists, so Radix parks focus on "Close"; take it back.
  useEffect(() => {
    if (focusOnMount) inputRef.current?.focus()
  }, [focusOnMount])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (value.trim()) onSubmit(value.trim())
  }
  return (
    <form onSubmit={submit} className="space-y-1">
      <Label htmlFor={inputId}>{t('tyreStorage.scan.codeLabel')}</Label>
      <div className="flex gap-2">
      <Input
        id={inputId}
        ref={inputRef}
        className="min-h-11 flex-1 font-mono uppercase text-base placeholder:normal-case"
        value={value}
        maxLength={64}
        autoComplete="off"
        autoCapitalize="characters"
        placeholder={t('tyreStorage.scan.codePlaceholder')}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button type="submit" className="min-h-11" disabled={disabled || !value.trim()}>
        {t('tyreStorage.scan.open')}
      </Button>
      </div>
    </form>
  )
}

function CameraPanel({ onDecoded, onFailed }: { onDecoded: (text: string) => void; onFailed: () => void }) {
  const { t } = useTranslation('inventory')
  const { videoRef, status, torchAvailable, torchOn, toggleTorch } = useCameraScan(onDecoded)
  const failed = status === 'denied' || status === 'unavailable'
  useEffect(() => {
    if (failed) onFailed()
  }, [failed, onFailed])
  return (
    <div className="space-y-2">
      <div className="relative aspect-square w-full overflow-hidden rounded-md bg-muted">
        <video ref={videoRef} muted playsInline className="h-full w-full object-cover" aria-label={t('tyreStorage.scan.cameraLabel')} />
      </div>
      {torchAvailable ? (
        <SheetFooter>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 gap-2"
            aria-pressed={torchOn}
            onClick={toggleTorch}
          >
            {torchOn ? <FlashlightOff className="h-5 w-5" /> : <Flashlight className="h-5 w-5" />}
            {t('tyreStorage.scan.torch')}
          </Button>
        </SheetFooter>
      ) : null}
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t(status === 'denied' ? 'tyreStorage.scan.cameraDenied' : 'tyreStorage.scan.cameraUnavailable')}
        </p>
      ) : null}
    </div>
  )
}

function ScannerBody({ initialCode, onClose }: Props) {
  const { t } = useTranslation('inventory')
  const flow = useTyreLabelOpen(onClose)
  const { open } = flow
  const hasCamera = initialCode === null
  const [cameraFailed, setCameraFailed] = useState(false)
  const markCameraFailed = useCallback(() => setCameraFailed(true), [])
  const pendingCode = useRef(initialCode)
  useEffect(() => {
    const code = pendingCode.current
    if (code === null) return
    pendingCode.current = null
    void open(code)
  }, [open])
  const kind = flow.state.kind
  const lastTried = useRef<string | null>(null)
  const lastFailed = useRef<string | null>(null)
  useEffect(() => {
    if (kind === 'error') lastFailed.current = lastTried.current
  }, [kind])
  // Keep scanning after a failed lookup, but never re-resolve the text that just failed.
  const onDecoded = (text: string) => {
    if (kind === 'resolving' || kind === 'switchSite' || text === lastFailed.current) return
    lastTried.current = text
    void open(text)
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      {hasCamera ? <CameraPanel onDecoded={onDecoded} onFailed={markCameraFailed} /> : null}
      {flow.state.kind === 'switchSite' ? (
        <SiteSwitchPrompt
          siteName={flow.state.target.siteName}
          isSwitching={flow.isSwitching}
          onConfirm={() => void flow.confirmSwitch()}
          onCancel={flow.reset}
        />
      ) : (
        <>
          <ScanMessage state={flow.state} />
          <ManualCodeForm focusOnMount={!hasCamera || cameraFailed} disabled={flow.state.kind === 'resolving'} onSubmit={(text) => void open(text)} />
        </>
      )}
      <SheetFooter>
        <Button variant="outline" className="min-h-11" onClick={onClose}>
          {t('tyreStorage.scan.close')}
        </Button>
      </SheetFooter>
    </div>
  )
}

/** Scanner sheet. Loaded lazily, so `barcode-detector` stays out of the main bundle. */
export default function TyreLabelScannerSheet({ initialCode, onClose }: Props) {
  const { t } = useTranslation('inventory')
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side="bottom" className="h-full overflow-y-auto sm:mx-auto sm:h-auto sm:max-w-md sm:rounded-t-lg">
        <SheetHeader>
          <SheetTitle>{t('tyreStorage.scan.title')}</SheetTitle>
        </SheetHeader>
        <div className="mt-4">
          <LazyNamespaceContentGate namespaces={['inventory']}>
            <ScannerBody initialCode={initialCode} onClose={onClose} />
          </LazyNamespaceContentGate>
        </div>
      </SheetContent>
    </Sheet>
  )
}
