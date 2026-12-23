import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/** The server-rendered pages of a PDF preview, scaled to the available width. */
export function PdfPreviewPages({
  pages,
  title,
  className,
  testId,
}: {
  pages: string[]
  title: string
  className?: string
  testId?: string
}) {
  const { t } = useTranslation('common')
  return (
    <div
      role='group'
      aria-label={title}
      // No scroll box of its own: the surrounding dialog or page scrolls.
      className={cn('space-y-3 rounded-md border bg-muted p-2', className)}
      data-testid={testId}
    >
      {pages.map((page, index) => (
        <img
          key={index}
          src={page}
          alt={t('pdfPreview.pageAlt', { title, page: index + 1, total: pages.length })}
          className='mx-auto block w-full max-w-3xl shadow-sm'
        />
      ))}
    </div>
  )
}
