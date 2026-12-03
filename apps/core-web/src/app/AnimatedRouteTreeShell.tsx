import * as React from 'react'
import type { ReactNode } from 'react'
import { Routes, useLocation } from 'react-router-dom'
import { LayoutGroup } from 'framer-motion'
import { RoutePendingFallback } from './RoutePendingFallback'

export function AnimatedRouteTreeShell({
  layoutGroupId,
  children,
}: {
  layoutGroupId: string
  children: ReactNode
}) {
  const location = useLocation()

  return (
    <LayoutGroup id={layoutGroupId}>
      <React.Suspense fallback={<RoutePendingFallback pathname={location.pathname} />}>
        <Routes location={location}>{children}</Routes>
      </React.Suspense>
    </LayoutGroup>
  )
}
