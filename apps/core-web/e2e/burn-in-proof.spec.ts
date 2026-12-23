import { test } from '@playwright/test'

// TEMPORARY: a spec whose tests are all skipped must be named in the burn-in summary. Removed in the next commit.
test.skip('never runs', () => {})
