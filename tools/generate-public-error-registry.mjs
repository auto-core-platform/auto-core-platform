#!/usr/bin/env node
import { runRegistryGeneration } from './public-error-registry-lib.mjs'

try {
  const result = runRegistryGeneration()
  console.log(
    `Generated public error registry (${result.codeCount} codes, ${result.publicCount} public wire codes).`,
  )
  for (const file of result.files) {
    console.log(`  ${file}`)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
