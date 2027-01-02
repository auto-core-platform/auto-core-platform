import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { CLIENT_SAFE_HTTP_ERROR_CODES } from '../common/errors/client-safe-http-error-codes.js';

// AUT-3585: a code-less or unpublished 4xx reaches the client as HTTP_4xx, so the form cannot say what is wrong.
const CLIENT_EXCEPTION =
  /^(BadRequest|Forbidden|NotFound|Conflict|UnprocessableEntity|PayloadTooLarge)Exception$/;
/** Arguments typed to carry a `code` of their own. */
const CODED_ARGUMENTS = ['issue', 'result.error'];

const root = join(process.cwd(), 'src/vehicle-stock');
const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
  .map((file) =>
    ts.createSourceFile(
      file,
      readFileSync(join(root, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    ),
  );

function visit(node: ts.Node, each: (node: ts.Node) => void): void {
  each(node);
  ts.forEachChild(node, (child) => visit(child, each));
}

function thrownWithoutCode(source: ts.SourceFile): string[] {
  const found: string[] = [];
  visit(source, (node) => {
    if (!ts.isNewExpression(node)) return;
    if (!CLIENT_EXCEPTION.test(node.expression.getText())) return;
    const argument = node.arguments?.[0];
    const coded =
      argument &&
      (CODED_ARGUMENTS.includes(argument.getText()) ||
        (ts.isObjectLiteralExpression(argument) &&
          argument.properties.some(
            (property) => property.name?.getText() === 'code',
          )));
    if (!coded) found.push(`${source.fileName}: ${node.getText()}`);
  });
  return found;
}

/** Codes written out in the module: `code: 'X'`, `code: X_CONSTANT` and `refusal('X', …)`. */
function writtenCodes(): string[] {
  const constants = new Map<string, string>();
  const references: ts.Expression[] = [];
  for (const source of sources) {
    visit(source, (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        node.initializer &&
        ts.isStringLiteral(node.initializer)
      ) {
        constants.set(node.name.getText(), node.initializer.text);
      }
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'code') {
        references.push(node.initializer);
      }
      if (
        ts.isCallExpression(node) &&
        node.expression.getText() === 'refusal' &&
        node.arguments[0]
      ) {
        references.push(node.arguments[0]);
      }
    });
  }
  return references.flatMap((node) => {
    const code = ts.isStringLiteral(node)
      ? node.text
      : constants.get(node.getText());
    return code && /^[A-Z][A-Z0-9_]+$/.test(code) ? [code] : [];
  });
}

describe('vehicle-stock error codes (AUT-3585)', () => {
  it('throws no 4xx without its own code', () => {
    expect(sources.flatMap(thrownWithoutCode)).toEqual([]);
  });

  it('publishes every written code, so the client receives it', () => {
    const codes = writtenCodes();
    expect(codes).toContain('KAUFVERTRAG_CONTRACT_DATE_REQUIRED');
    expect(codes).toContain('TRADE_IN_ALLOWANCE_INVALID');
    expect(
      codes.filter((code) => !CLIENT_SAFE_HTTP_ERROR_CODES.has(code)),
    ).toEqual([]);
  });
});
