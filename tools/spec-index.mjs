#!/usr/bin/env node
// Prints the index of the feature specs, or checks their frontmatter. See tools/spec-index-lib.mjs.
// Usage: node tools/spec-index.mjs [--check]
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runSpecIndex } from './spec-index-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const specRoot = 'docs/internal/02-Feature-Specs'

const { exitCode, output } = runSpecIndex(process.argv.slice(2), path.join(repoRoot, specRoot), specRoot)
const print = exitCode === 0 ? console.log : console.error
print(output.join('\n'))
process.exitCode = exitCode
