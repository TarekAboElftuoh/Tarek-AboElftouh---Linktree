import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { clientId } = require('../../api/_lib/rate-limit');
const id = (ip: string): string => clientId({ headers: { 'x-real-ip': ip } });

describe('rate limit client buckets', () => {
  it('puts every address of one IPv6 /64 in the same bucket', () => {
    const first = id('2001:db8:1:2::1');
    expect(id('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff')).toBe(first);
    expect(id('2001:db8:1:2:abcd::9%eth0')).toBe(first);
    expect(id('2001:db8:1:3::1')).not.toBe(first);
  });

  it('keeps IPv4 clients apart, including IPv4-mapped forms', () => {
    expect(id('203.0.113.1')).not.toBe(id('203.0.113.2'));
    expect(id('::ffff:203.0.113.1')).toBe(id('203.0.113.1'));
    expect(id('::ffff:cb00:7102')).toBe(id('203.0.113.2'));
  });
});
