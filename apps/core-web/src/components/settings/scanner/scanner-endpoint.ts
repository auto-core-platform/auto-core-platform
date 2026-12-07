import { API_BASE_URL } from '@/api/client'

const SCANNER_SOAP_PATH = '/api/integrations/autoscan/soap'

/** Full autoscan SOAP endpoint of this environment: the API base URL, or this origin when the API is same-origin. */
export function scannerEndpointUrl(): string {
  return `${API_BASE_URL || window.location.origin}${SCANNER_SOAP_PATH}`
}
