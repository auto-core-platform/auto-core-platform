"""Inventory Markdown in a fixed Git revision. Candidate classifications require review."""

import argparse
import csv
import io
import re
import subprocess
from collections import Counter
from pathlib import Path


RESTATES = 'Restates code or types'
CHECK = 'Mechanically enforceable'
JUDGMENT = 'Irreducible judgment call'

CHECKS = (
    (r'\b(?:openapi:check|api:types:check|api:routes:check|contract drift|regenerate both)\b', '.github/workflows/build.yaml'),
    (r'\b(?:transition-duration|intent-prefetch|mutation-classification|registry-parity|interaction-baselines)\b', 'apps/core-web/src/features/interaction/guards/'),
    (r'\b(?:i18n:check|error-codes:check|i18next/no-literal-string)\b', 'tools/i18n-check.mjs'),
    (r'\b(?:spec-quality|focused tests?|bare toHaveBeenCalled|existence-only assertions?)\b', 'tools/spec-quality-lib.mjs'),
    (r'\b(?:e2e-dates:check|date literals?|hardcoded calendar dates?)\b', 'tools/e2e-date-literals-lib.mjs'),
    (r'\b(?:type-only imports?|verbatimModuleSyntax)\b', 'apps/core-web/tsconfig.app.json'),
    (r'\b(?:lint:prisma-tenant|Prisma tenant isolation)\b', 'apps/core-api/package.json'),
    (r'\b(?:ui-screenshots-check|attachment names|testInfo\.attach)\b', '.github/scripts/ui-screenshots-check.mjs'),
    (r'\b(?:fallow audit|code health gate|gate-override)\b', '.github/workflows/build.yaml'),
    (r'\b(?:bug.regression.at.base|red.on.base)\b', '.github/workflows/bug-regression-at-base.yaml'),
    (r'\b(?:risk-from-paths|minimum risk)\b', '.github/scripts/risk-from-paths.mjs'),
    (r'\b(?:palette classes|palette ratchet|tokens ratchet)\b', 'apps/core-web/eslint-tokens-ratchet.config.js'),
)

NEW_CHECK_CUES = re.compile(
    r'\b(?:must|never|always|required|ensure|only|enforce[sd]?)\b.*'
    r'\b(?:import|field|status|query|schema|route|migration|test|compiler|lint|class|file|type|code|CI)\b',
    re.IGNORECASE,
)
CODE_REF = re.compile(r'`([^`\r\n]+?\.(?:[cm]?[jt]sx?|json|yml|yaml|sql|prisma|css|sh))`')
MARKER = re.compile(r'^(?:\s*[-+*]\s+|\s*\d+[.)]\s+|\s*\||\s*>)')


def git(*args, **kwargs):
    return subprocess.run(['git', *args], check=True, stdout=subprocess.PIPE, **kwargs).stdout


def audience(path):
    if path.startswith('docs-site/'):
        return 'public documentation'
    if path.endswith('.LICENSE.md'):
        return 'license'
    if path.startswith('apps/core-api/src/mcp/'):
        return 'runtime MCP clients'
    if path.startswith('.agents/') or path.startswith('.cursor/rules/') or path.lower().endswith(('agents.md', 'claude.md')):
        return 'agent instructions'
    if path.startswith('.github/') or 'runbook' in path.lower() or path.startswith('docs/local-'):
        return 'operational documentation'
    return 'architecture, specifications and engineering reference'


def prose(path):
    return path.endswith(('.md', '.mdc', '.mdx', '.markdown', '.rules')) or path.startswith('.cursor/rules/')


def inventory_path(path):
    return prose(path) or path.startswith(('.agents/skills/', 'docs/internal/.architecture/'))


def blocks(text):
    section = ''
    lines = []
    start = 0
    fence = ''
    for number, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        heading = re.match(r'^#{1,6}\s+(.+)$', line)
        delimiter = re.match(r'^(`{3,}|~{3,})', stripped)
        boundary = not fence and (not stripped or heading or delimiter or MARKER.match(line))
        if boundary and lines:
            yield start, number - 1, section, ' '.join(lines)
            lines = []
        if not fence and heading:
            section = heading[1]
        elif stripped:
            if not lines:
                start = number
            lines.append(stripped)
        if delimiter and (not fence or delimiter[1][0] == fence[0]):
            if fence:
                yield start, number, section, ' '.join(lines)
                lines = []
            fence = '' if fence else delimiter[1]
    if lines:
        yield start, number, section, ' '.join(lines)


def candidate(claim, paths):
    for pattern, evidence in CHECKS:
        if re.search(pattern, claim, re.IGNORECASE):
            return CHECK, 'existing check candidate', evidence
    if NEW_CHECK_CUES.search(claim):
        return CHECK, 'enforcement gap candidate', ''
    for path in CODE_REF.findall(claim):
        if path in paths:
            return RESTATES, 'verify referenced code covers the whole claim', path
    return JUDGMENT, 'manual adjudication required', ''


def tracked_files(revision):
    files = {}
    for raw in git('ls-tree', '-r', '-z', '-l', revision).split(b'\0'):
        if raw:
            metadata, name = raw.split(b'\t', 1)
            _, kind, sha, size = metadata.split()
            if kind == b'blob':
                files[name.decode()] = (sha, int(size))
    return files


def inventory(revision, output):
    files = tracked_files(revision)
    docs = {path: metadata for path, metadata in files.items() if inventory_path(path)}
    contents = io.BytesIO(git('cat-file', '--batch', input=b'\n'.join(sha for sha, _ in docs.values()) + b'\n'))
    output.mkdir(parents=True, exist_ok=True)
    with (output / 'files.csv').open('w', encoding='utf-8-sig', newline='') as manifest, \
         (output / 'claims.csv').open('w', encoding='utf-8-sig', newline='') as claims:
        file_rows = csv.writer(manifest)
        file_rows.writerow(['revision', 'file', 'git_blob_bytes', 'audience', 'restates', 'mechanical', 'judgment_candidates'])
        claim_rows = csv.writer(claims)
        claim_rows.writerow(['file', 'start_line', 'end_line', 'section', 'candidate_class', 'review_status', 'evidence', 'excerpt'])
        for path, (sha, size) in docs.items():
            assert contents.readline().split() == [sha, b'blob', str(size).encode()]
            body = contents.read(size).decode('utf-8-sig')
            assert contents.read(1) == b'\n'
            totals = Counter()
            if not prose(path):
                body = '\n'.join(line.removeprefix('# ') if line.startswith('# ') else ''
                                 for line in body.splitlines()) if path.endswith('.yml') else ''
            for start, end, section, claim in blocks(body):
                if not any(char.isalnum() for char in claim):
                    continue
                classification, status, evidence = candidate(claim, files)
                claim_rows.writerow([path, start, end, section, classification, status, evidence, claim[:180]])
                totals[classification] += 1
            file_rows.writerow([revision, path, size, audience(path), totals[RESTATES], totals[CHECK], totals[JUDGMENT]])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('revision')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    inventory(git('rev-parse', args.revision).decode().strip(), args.output)
