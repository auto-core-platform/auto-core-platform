import { API_BASE_URL } from '@/api/client'

const SCANNER_SOAP_PATH = '/api/integrations/autoscan/soap'

/**
 * Full autoscan SOAP endpoint. autoscan must call the direct core-api (Cloud Run) origin, not the Firebase Hosting
 * rewrite, so the trusted proxy hop count stays right (ADR autoscan-scanner-integration). That origin is
 * `VITE_SOCKET_BASE_URL` in deployed builds; local runs fall back to the API base URL or this origin.
 */
export function scannerEndpointUrl(): string {
  const base = import.meta.env.VITE_SOCKET_BASE_URL?.replace(/\/$/, '') || API_BASE_URL || window.location.origin
  return `${base}${SCANNER_SOAP_PATH}`
}
