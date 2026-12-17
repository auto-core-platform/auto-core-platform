/** ElevenLabs voice demo agent for internal product demos (off unless explicitly enabled). */
export function isDemoAgentEnabled(): boolean {
  return import.meta.env.VITE_ENABLE_DEMO_AGENT === 'true'
}
