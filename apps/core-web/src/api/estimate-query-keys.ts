/** Query-key roots of the estimate views, in a module of their own so the realtime map does not load the API clients. */
export const estimateQueryRoots = {
  estimates: ['workshop', 'estimates'] as const,
  communications: ['workshop', 'communications'] as const,
  followUps: ['follow-up'] as const,
}
