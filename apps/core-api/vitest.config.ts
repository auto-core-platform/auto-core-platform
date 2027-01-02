import { configDefaults, defineConfig, type Plugin } from 'vitest/config';

/** Unit specs only. The E2E specs in test/ run in Jest (test/jest-e2e.json). */
const UNIT_SPECS = ['src/**/*.spec.ts', 'scripts/**/*.spec.ts'];

/**
 * Specs that fail in the vm context of project 'api' (pool 'vmForks') and run in 'api-forks' instead: there a CommonJS package
 * cannot load another package with `import()`, so for example the real storage client never sends a request.
 */
const FORKS_SPECS = ['src/import/import-gcs-media-client.spec.ts'];

/** Vitest drops `--exclude` of the command line when there are projects. CI and `npm run verify:changed` need it. */
const passExcludeToProjects: Plugin = {
  name: 'pass-exclude-to-projects',
  configureVitest({ project, vitest }) {
    project.config.exclude.push(...(vitest.config.cliExclude ?? []));
  },
};

export default defineConfig({
  plugins: [passExcludeToProjects],
  test: {
    environment: 'node',
    maxWorkers: process.env.CI ? '100%' : undefined,
    // One flaky test would throw a PR out of the merge queue and rebuild every PR behind it. Local runs stay strict.
    // The summary of the CI job lists the tests that passed only on the retry.
    retry: process.env.CI ? 1 : 0,
    // A worker keeps memory of every file it ran. Above this limit a fresh one takes the next file. Vitest reads it only here,
    // not in a project.
    vmMemoryLimit: '1500MB',
    // Four workers have to fit on a 16 GB runner. A file that needs more fails alone and does not freeze the runner.
    execArgv: ['--max-old-space-size=2560'],
    // Full values in the titles of `it.each`, so that two rows never get the same name.
    taskTitleValueFormatTruncate: 0,
    globalSetup: ['./test/typst-global-setup.mjs'],
    setupFiles: ['./test/vitest-setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'api',
          // Every file has its own modules, as in Jest, but the worker stays: about three times as fast as 'forks'.
          pool: 'vmForks',
          include: UNIT_SPECS,
          exclude: [...configDefaults.exclude, ...FORKS_SPECS],
        },
      },
      {
        extends: true,
        test: { name: 'api-forks', pool: 'forks', include: FORKS_SPECS },
      },
    ],
  },
});
