import { useSyncExternalStore } from 'react'

import {
  getScopeContextDigest,
  isScopeContextQuarantined,
  isScopeHandshakeBlocking,
  isScopeExplicitRefreshRequired,
  subscribeScopeContextClient,
  scopeContextReadyForCursorList,
} from '@/auth/scope-context-client'

export function useScopeContextDigest(): string | undefined {
  return useSyncExternalStore(subscribeScopeContextClient, getScopeContextDigest, getScopeContextDigest)
}

export function useScopeContextReady(): boolean {
  return useSyncExternalStore(
    subscribeScopeContextClient,
    scopeContextReadyForCursorList,
    scopeContextReadyForCursorList,
  )
}

export function useScopeExplicitRefreshRequired(): boolean {
  return useSyncExternalStore(subscribeScopeContextClient, isScopeExplicitRefreshRequired, isScopeExplicitRefreshRequired)
}

export function useScopeContextQuarantined(): boolean {
  return useSyncExternalStore(subscribeScopeContextClient, isScopeContextQuarantined, isScopeContextQuarantined)
}

export function useScopeHandshakeBlocking(): boolean {
  return useSyncExternalStore(subscribeScopeContextClient, isScopeHandshakeBlocking, isScopeHandshakeBlocking)
}
