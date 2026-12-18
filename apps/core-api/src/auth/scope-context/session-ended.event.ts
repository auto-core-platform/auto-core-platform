/** AUT-2746: emitted by logout; realtime sockets and MCP sessions of that user in these tenants must close. */
export const SESSION_ENDED_EVENT = 'auth.session-ended';

export type SessionEndedEvent = {
  userId: string;
  tenantIds: readonly string[];
};
