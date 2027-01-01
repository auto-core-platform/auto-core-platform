export const taskDefaults: Readonly<Record<string, unknown>> = {
  // Record pages show their open tasks (AUT-4521).
  '/api/tasks': { data: [] },

  // The dashboard's "Meine Aufgaben" card.
  '/api/tasks/mine': { tasks: [], follow_ups: [], for_reassignment: [], bill_holds: [] },

  // The sidebar asks for unread assignments.
  '/api/tasks/notices': { unread: 0 },
}
