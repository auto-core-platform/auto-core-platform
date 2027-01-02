/** The read of a member's role set for the history row (AUT-870); other member reads select or include `role`. */
export function roleHistoryRead(args?: {
  select?: { role?: unknown; roleAssignments?: unknown };
}) {
  return args?.select?.roleAssignments && !args.select.role
    ? { authorization_version: 1, roleAssignments: [] }
    : undefined;
}
