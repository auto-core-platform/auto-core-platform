import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DOMAIN_EVENT_TYPES } from '../../domain-event-store/domain-event.constants.js';
import { PUBLIC_API_SCOPES } from '../public-api-scopes.js';
import { verifyWebhook } from './standard-webhooks.js';

const GUIDE_PATH = resolve(
  process.cwd(),
  '../../docs/internal/02-Feature-Specs/Platform/partner-api-webhooks-developer-guide.md',
);
const guide = readFileSync(GUIDE_PATH, 'utf8');

function fixture(name: string): string {
  const match = new RegExp(
    `<!-- docs-fixture:${name} -->([\\s\\S]*?)<!-- /docs-fixture:${name} -->`,
  ).exec(guide);
  if (!match) {
    throw new Error(`Missing docs fixture ${name}`);
  }
  return match[1];
}

function codes(block: string): string[] {
  return [...block.matchAll(/^\| `([^`]+)`/gm)].map((m) => m[1]);
}

describe('partner API developer guide (AUT-1159)', () => {
  it('names every public API scope', () => {
    expect(codes(fixture('scopes')).sort()).toEqual(
      [...PUBLIC_API_SCOPES].sort(),
    );
  });

  it('names every event type the platform writes', () => {
    expect(codes(fixture('event-types')).sort()).toEqual(
      Object.values(DOMAIN_EVENT_TYPES).sort(),
    );
  });

  it('documents dry_run and the signing headers', () => {
    expect(guide).toContain('dry_run');
    for (const header of [
      'webhook-id',
      'webhook-timestamp',
      'webhook-signature',
    ]) {
      expect(guide).toContain(header);
    }
  });

  describe('signed example', () => {
    const example = fixture('signed-example');
    const field = (name: string) =>
      new RegExp(`^${name}:\\s+(.+)$`, 'm').exec(example)?.[1].trim() ?? '';
    const body = example.split('body:\n')[1].split('\n```')[0];
    const headers = {
      'webhook-id': field('webhook-id'),
      'webhook-timestamp': field('webhook-timestamp'),
      'webhook-signature': field('webhook-signature'),
    };
    const at = new Date(Number(headers['webhook-timestamp']) * 1000);

    it('verifies with the platform verifier', () => {
      expect(verifyWebhook([field('secret')], headers, body, at)).toBe(true);
    });

    it('carries the documented payload shape and no contact data', () => {
      const parsed = JSON.parse(body) as { type: string; sequence: string };
      expect(Object.values(DOMAIN_EVENT_TYPES)).toContain(parsed.type);
      expect(typeof parsed.sequence).toBe('string');
      expect(body).not.toMatch(/@|phone|email|street|name/i);
    });
  });

  it('holds no live secret or customer name', () => {
    expect(guide).not.toMatch(/acp_live_[0-9a-f]{8}-/);
    expect(guide.match(/whsec_[A-Za-z0-9+/=]{20,}/g)).toEqual([
      'whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
    ]);
  });
});
