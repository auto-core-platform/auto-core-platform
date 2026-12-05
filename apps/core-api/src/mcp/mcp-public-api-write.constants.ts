/**
 * Pipeline action of the public appointment request (ADR-0042 section 4). It runs through the MCP write
 * pipeline but is not an MCP tool: it never appears in the tool list, only public API routes call it.
 */
export const PUBLIC_API_APPOINTMENT_ACTION = 'public_api_appointment';

/** Agent id prefix of an API key principal (`api_key:<keyId>`). */
export const API_KEY_AGENT_PREFIX = 'api_key:';

export function apiKeyAgentId(apiKeyId: string): string {
  return `${API_KEY_AGENT_PREFIX}${apiKeyId}`;
}
