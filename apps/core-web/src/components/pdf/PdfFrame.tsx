import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * A server-rendered PDF in a frame, through an object URL. No `sandbox`: Chromium does not run its PDF viewer in a
 * sandboxed frame. Only PDFs from our own renderer belong here, never uploaded files.
 */
export function PdfFrame({
  pdf,
  title,
  className,
  testId,
}: {
  pdf: Blob
  title: string
  className?: string
  testId?: string
}) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const next = URL.createObjectURL(pdf)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [pdf])

  return <iframe src={url} title={title} className={cn('block w-full rounded-md border bg-muted', className)} data-testid={testId} />
}
