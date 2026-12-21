import { BlockList, isIP } from 'node:net';

/**
 * Destinations an outbound call may never reach (SSRF guard): private, loopback, link-local (incl. the cloud
 * metadata address 169.254.169.254), CGNAT, documentation, multicast and reserved ranges, and for IPv6
 * `fc00::/7` (incl. fd00:ec2::254), link-local, multicast, NAT64 and every IPv4-mapped form.
 */
const BLOCKED = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['168.63.129.16', 32],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['2002::', 16],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv6');
}

export const OUTBOUND_HTTPS_PORT = '443';

export function isBlockedOutboundAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) {
    return true;
  }
  if (family === 4) {
    return BLOCKED.check(address, 'ipv4');
  }
  // Every IPv4-mapped form (::ffff:a.b.c.d, ::ffff:7f00:1, 0:0:0:0:0:ffff:...) is refused outright. The WHATWG
  // parser normalizes all spellings to the compressed `::ffff:` prefix.
  const canonical = new URL(`http://[${address}]/`).hostname;
  return canonical.startsWith('[::ffff:') || BLOCKED.check(address, 'ipv6');
}

export type OutboundUrlCheck =
  { ok: true; url: URL; hostname: string } | { ok: false };

const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal'];

/**
 * Syntactic check shared by configuration time and every send: HTTPS only, port 443, no credentials, no
 * local host names, and a literal IP must be public. DNS answers are checked again at send time.
 */
export function checkOutboundUrl(raw: string): OutboundUrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false };
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port !== '' && url.port !== OUTBOUND_HTTPS_PORT) ||
    !hostname ||
    hostname === 'localhost' ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return { ok: false };
  }
  if (isIP(hostname) !== 0 && isBlockedOutboundAddress(hostname)) {
    return { ok: false };
  }
  return { ok: true, url, hostname };
}
