import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

/** Without a description the sheet must opt out of the Radix aria-describedby link (AUT-2629). */
export function plannerSheetContentProps(description: string | undefined) {
  return description ? {} : { 'aria-describedby': undefined }
}

export function PlannerSheetHeader({ title, description }: { title: string; description: string | undefined }) {
  return (
    <SheetHeader className="space-y-0 sm:min-h-28 sm:pr-52">
      <div>
        <SheetTitle>{title}</SheetTitle>
        {description ? <SheetDescription>{description}</SheetDescription> : null}
      </div>
    </SheetHeader>
  )
}
