import { BlockList, isIP } from 'node:net';

// Direct Cloud Run URL: exactly one trusted hop (the Google front end).
export const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_TRUSTED_PROXY_HOPS = 10;

export type TrustProxySetting =
  number | ((address: string, hopIndex: number) => boolean);

export function parseTrustedProxyHops(raw: string | undefined): number {
  const value = raw?.trim();
  if (!value) {
    return DEFAULT_TRUSTED_PROXY_HOPS;
  }
  if (!/^\d+$/.test(value) || Number(value) > MAX_TRUSTED_PROXY_HOPS) {
    throw new Error(
      `TRUSTED_PROXY_HOPS must be an integer between 0 and ${MAX_TRUSTED_PROXY_HOPS}`,
    );
  }
  return Number(value);
}

function invalidCidr(entry: string): Error {
  return new Error(
    `TRUSTED_PROXY_CIDRS contains an invalid address range: ${entry}`,
  );
}

function parseCidr(entry: string): {
  network: string;
  prefix: number;
  family: 'ipv4' | 'ipv6';
} {
  const match = /^([^/]+)(?:\/(\d{1,3}))?$/.exec(entry);
  const version = match ? isIP(match[1]) : 0;
  if (!match || version === 0) {
    throw invalidCidr(entry);
  }
  const bits = version === 4 ? 32 : 128;
  const prefix = match[2] === undefined ? bits : Number(match[2]);
  if (prefix > bits) {
    throw invalidCidr(entry);
  }
  return { network: match[1], prefix, family: version === 4 ? 'ipv4' : 'ipv6' };
}

// Entries are separated by ',' or ';' (';' keeps gcloud --set-env-vars, which
// splits on commas, usable for several ranges).
export function parseTrustedProxyCidrs(raw: string | undefined): BlockList {
  const list = new BlockList();
  for (const entry of (raw ?? '').split(/[,;]/).map((part) => part.trim())) {
    if (entry) {
      const { network, prefix, family } = parseCidr(entry);
      list.addSubnet(network, prefix, family);
    }
  }
  return list;
}

function stripIpv4Mapping(address: string): string {
  return address.startsWith('::ffff:') ? address.slice(7) : address;
}

// Hop 0 is the socket peer (Google front end). It is always trusted when
// hops >= 1. Further hops are trusted only when their address is in the
// configured proxy ranges (e.g. the Firebase Hosting egress), so a direct
// client cannot make its own forged X-Forwarded-For entries count as proxies.
export function resolveTrustProxySetting(
  hopsRaw: string | undefined,
  cidrsRaw: string | undefined,
): TrustProxySetting {
  const hops = parseTrustedProxyHops(hopsRaw);
  const ranges = parseTrustedProxyCidrs(cidrsRaw);
  if (ranges.rules.length === 0) {
    return hops;
  }
  return (address, hopIndex) => {
    if (hopIndex < hops) {
      return true;
    }
    const ip = stripIpv4Mapping(address);
    const version = isIP(ip);
    return version !== 0 && ranges.check(ip, version === 4 ? 'ipv4' : 'ipv6');
  };
}
