import { useEffect, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export interface RecordTab {
  id: string
  label: string
  content: ReactNode
  count?: number
}

const TAB =
  'min-h-11 shrink-0 rounded-none border-b-2 border-transparent bg-transparent px-3 data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none'

/**
 * Parts of a record that are not needed at the same time. The open one is in the address (`?tab=`), the first is the
 * default, and a tab the member may not see is simply not passed. One line at every width: a narrow page scrolls the
 * line, and its faded end shows that more follows.
 */
export function RecordTabs({ tabs, label }: { tabs: readonly (RecordTab | null | false)[]; label: string }) {
  const [params, setParams] = useSearchParams()
  const list = useRef<HTMLDivElement>(null)
  const shown = tabs.filter((tab): tab is RecordTab => Boolean(tab))
  const first = shown[0]
  const open = shown.find((tab) => tab.id === params.get('tab')) ?? first
  const openId = open?.id
  // A tab opened by its address may stand outside the narrow line.
  useEffect(() => {
    const line = list.current
    const active = line?.querySelector<HTMLElement>('[data-state="active"]')
    // Only the line itself scrolls, never the page.
    if (line && active) line.scrollLeft = active.offsetLeft - line.offsetLeft - (line.clientWidth - active.offsetWidth) / 2
  }, [openId])
  if (!first || !open) return null
  const change = (id: string) => {
    const next = new URLSearchParams(params)
    if (id === first.id) next.delete('tab')
    else next.set('tab', id)
    setParams(next, { replace: true })
  }
  return (
    <Tabs value={open.id} onValueChange={change}>
      <TabsList ref={list} aria-label={label} className="pr-8 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] flex h-auto w-full justify-start overflow-x-auto rounded-none border-b bg-transparent py-0 pl-0 [scrollbar-width:none]">
        {shown.map(({ id, label: text, count }) => (
          <TabsTrigger key={id} value={id} className={TAB}>
            {text}
            {count ? <span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{count}</span> : null}
          </TabsTrigger>
        ))}
      </TabsList>
      {shown.map(({ id, content }) => (
        <TabsContent key={id} value={id} className="mt-3 space-y-3">{content}</TabsContent>
      ))}
    </Tabs>
  )
}
