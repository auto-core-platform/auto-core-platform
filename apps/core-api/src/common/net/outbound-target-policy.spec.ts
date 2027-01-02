import { describe, expect, it } from 'vitest';
import {
  checkOutboundUrl,
  isBlockedOutboundAddress,
} from './outbound-target-policy.js';

describe('outbound target policy (SSRF)', () => {
  it.each([
    '127.0.0.1',
    '127.255.0.9',
    '10.0.0.1',
    '172.16.5.4',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '169.254.0.1',
    '100.64.0.1',
    '100.127.255.255',
    '0.0.0.0',
    '168.63.129.16',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd00:ec2::254',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::7f00:1',
    '2002:7f00:1::1',
    '64:ff9b:1::1',
    '192.88.99.1',
    '64:ff9b::7f00:1',
    'not-an-ip',
  ])('blocks %s', (address) => {
    expect(isBlockedOutboundAddress(address)).toBe(true);
  });

  it.each([
    '93.184.216.34',
    '8.8.8.8',
    '172.32.0.1',
    '100.128.0.1',
    '2606:4700:4700::1111',
  ])('allows public address %s', (address) => {
    expect(isBlockedOutboundAddress(address)).toBe(false);
  });

  it.each([
    'http://example.com/hook',
    'http://127.0.0.1/',
    'https://127.0.0.1/',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/',
    'https://[fd00:ec2::254]/',
    'https://2130706433/',
    'https://0x7f.1/',
    'https://localhost/',
    'https://printer.local/',
    'https://db.internal/',
    'https://user:pass@example.com/',
    'https://example.com:8443/',
    'ftp://example.com/',
    'file:///etc/passwd',
    'not a url',
    '',
  ])('refuses %s', (url) => {
    expect(checkOutboundUrl(url).ok).toBe(false);
  });

  it.each([
    'https://example.com/hook',
    'https://example.com:443/a?b=1',
    'https://93.184.216.34/x',
  ])('accepts %s', (url) => {
    expect(checkOutboundUrl(url).ok).toBe(true);
  });
});
