import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { STATUSES, parseSpec, runSpecIndex, specErrors } from './spec-index-lib.mjs'

const spec = (...frontmatter) => ['---', ...frontmatter, '---', '', '# Heading', ''].join('\n')
const errorsOf = (markdown) => specErrors(parseSpec('Finance/a.md', markdown))

describe('frontmatter check', () => {
  it('accepts every documented status', () => {
    for (const status of STATUSES) assert.deepEqual(errorsOf(spec('title: "A"', `status: ${status}`, 'status-note: "see b.md"')), [])
  })

  it('reads quoted values, comments and CRLF like YAML', () => {
    assert.deepEqual(errorsOf(spec("title: 'A'", 'status: "accepted"')), [])
    assert.deepEqual(errorsOf(spec('title: A', 'status: draft  # draft | proposed')), [])
    assert.deepEqual(errorsOf(spec('title: "A"', 'status: accepted').replaceAll('\n', '\r\n')), [])
    assert.equal(parseSpec('a.md', spec('title: "Import #2: \'open\' orders"')).title, "Import #2: 'open' orders")
  })

  it('rejects a missing or empty status', () => {
    for (const lines of [['title: "A"'], ['title: "A"', 'status:'], ['title: "A"', 'status: ""'], ['title: "A"', 'status: # draft']]) {
      const errors = errorsOf(spec(...lines))
      assert.equal(errors.length, 1)
      assert.match(errors[0], /^status is missing or not text; use one of: draft, /)
    }
  })

  it('rejects an unknown status, also quoted, with CRLF or in another case', () => {
    const unknown = ['approved', '"approved (Planner + SE, 2026-11-09)"', 'implemented-pending-legal-review', 'Draft']
    for (const status of unknown) {
      const markdown = spec('title: "A"', `status: ${status}`)
      for (const text of [markdown, markdown.replaceAll('\n', '\r\n')]) {
        const errors = errorsOf(text)
        assert.equal(errors.length, 1)
        assert.ok(errors[0].startsWith(`unknown status "${status.replaceAll('"', '')}"; use one of: `), errors[0])
      }
    }
  })

  it('rejects a missing title, and does not take the heading instead', () => {
    assert.deepEqual(errorsOf(spec('status: draft')), ['title is missing or not text (put it in quotes)'])
    for (const title of ['""', 'null', '2026', '"{{title}}"']) {
      assert.deepEqual(errorsOf(spec(`title: ${title}`, 'status: draft')), ['title is missing or not text (put it in quotes)'])
    }
  })

  it('rejects a file without closed and valid frontmatter, and ignores a status in the text', () => {
    const invalidYaml = [
      spec('title: "A"', 'status:draft'),
      spec('title: "A"', 'status: draft', 'status: accepted'),
      spec('title: Foo: bar', 'status: draft'),
      spec('title: "A', 'status: draft'),
    ]
    for (const text of ['# A\n\nstatus: draft\n', '---\ntitle: "A"\nstatus: draft\n', '', ...invalidYaml]) {
      assert.deepEqual(errorsOf(text), ['no valid YAML frontmatter; it needs at least title and status'])
    }
    assert.match(errorsOf('---\ntitle: "A"\n---\n\nstatus: draft\n\n---\n')[0], /^status is missing/)
  })
})

describe('superseded', () => {
  it('needs a note that names the successor', () => {
    for (const note of ['', 'status-note: [[new-spec]]']) {
      assert.deepEqual(errorsOf(spec('title: "A"', 'status: superseded', note)), ['superseded needs a status-note in quotes that names the successor'])
    }
    assert.deepEqual(errorsOf(spec('title: "A"', 'status: superseded', 'status-note: "[[new-spec]]"')), [])
  })
})

describe('command', () => {
  let root
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  const run = (...args) => runSpecIndex(args, root, 'specs')

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-index-'))
  })
  after(() => fs.rmSync(root, { recursive: true, force: true }))

  it('fails the check when there is no spec at all', () => {
    assert.deepEqual(run('--check'), { exitCode: 1, output: ['::error::No feature specs found in specs'] })
  })

  it('prints the index by folder and passes the check', () => {
    write('Sales/orders.md', spec('title: "Orders"', 'module: Sales', 'status: draft'))
    write('Finance/spike/README.md', spec('title: "Spike"', 'module: Finance', 'status: reference'))
    write('Finance/export.md', spec('title: "Export"', 'module: Finance', 'status: implemented', 'status-note: "legal review open"'))
    write('Finance/fixtures/cases.json', '{}')
    fs.mkdirSync(path.join(root, 'Finance/folder.md'))

    assert.deepEqual(run('--check'), { exitCode: 0, output: ['3 feature specs have a title and a valid status.'] })
    assert.deepEqual(run(), {
      exitCode: 0,
      output: [
        'status | title | module | file',
        '',
        '## specs/Finance/',
        'implemented (legal review open) | Export | Finance | export.md',
        '',
        '## specs/Finance/spike/',
        'reference | Spike | Finance | README.md',
        '',
        '## specs/Sales/',
        'draft | Orders | Sales | orders.md',
      ],
    })
  })

  it('names every invalid file and still lists it in the index', () => {
    write('Sales/notes.md', '# Notes\n')
    write('Sales/old.md', spec('title: "Old"', 'status: approved'))
    const check = run('--check')
    assert.equal(check.exitCode, 1)
    assert.deepEqual(
      check.output.map((line) => line.split('::')[1]),
      ['error file=specs/Sales/notes.md', 'error file=specs/Sales/old.md'],
    )
    assert.ok(run().output.includes('? | ? | ? | notes.md'))
  })

  it('refuses an unknown option instead of skipping the check', () => {
    assert.equal(run('--chek').exitCode, 2)
  })
})

describe('documentation of the statuses', () => {
  const internalDocs = new URL('../docs/internal/', import.meta.url)
  const read = (file) => fs.readFileSync(new URL(file, internalDocs), 'utf8')

  it('explains exactly the known statuses in the README', () => {
    const section = read('README.md').split('## Spec status')[1].split('\n## ')[0]
    assert.deepEqual([...section.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]), STATUSES)
  })

  it('offers them in the feature spec template', () => {
    assert.match(read('templates/Feature%20Spec.md'), new RegExp(`^status: draft {2}# ${STATUSES.join(' \\| ')}\\r?$`, 'm'))
  })
})
