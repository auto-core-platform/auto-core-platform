import { MoreHorizontal } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export type LeaveRowAction = { id?: string; label: string; destructive?: boolean; onClick: () => void }

/** Visible "…" menu of a leave row: the touch/keyboard second way to the context-menu actions. */
export function LeaveRowActions({ actions, label }: { actions: LeaveRowAction[]; label: string }) {
  if (actions.length === 0) return null
  return (
    <div className='flex justify-end' role='presentation' onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant='ghost' size='icon' className='size-11' aria-label={label}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          {actions.map((action) => (
            <DropdownMenuItem
              key={action.id ?? action.label}
              data-action-id={action.id}
              className={action.destructive ? 'min-h-11 text-destructive focus:text-destructive' : 'min-h-11'}
              onSelect={action.onClick}
            >
              {action.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
