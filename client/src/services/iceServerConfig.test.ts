import { describe, expect, it } from 'vitest';
import { getFallbackIceServers, resolveIceTransportPolicy } from './iceServerConfig.ts';

describe('iceServerConfig', () => {
  it('returns valid fallback Google STUN servers', () => {
    const servers = getFallbackIceServers();
    expect(Array.isArray(servers)).toBe(true);
    expect(servers.length).toBeGreaterThan(0);
    expect(servers.some((s) => typeof s.urls === 'string' && s.urls.includes('stun:stun.l.google.com:19302'))).toBe(true);
  });

  it('guarantees all fallback ICE server entries conform to RTCIceServer structure and include port 3478 STUN', () => {
    const servers = getFallbackIceServers();
    const allUrls: string[] = [];
    for (const server of servers) {
      if (typeof server.urls === 'string') {
        expect(server.urls).toMatch(/^stun:/);
        allUrls.push(server.urls);
      } else if (Array.isArray(server.urls)) {
        for (const url of server.urls) {
          expect(url).toMatch(/^stun:/);
          allUrls.push(url);
        }
      }
    }
    expect(allUrls.some((u) => u.includes(':3478'))).toBe(true);
    expect(allUrls.some((u) => u.includes(':19302'))).toBe(true);
  });

  it('supports relay-only testing mode via URL query parameter or localStorage', () => {
    expect(resolveIceTransportPolicy('', null)).toBe('all');
    expect(resolveIceTransportPolicy('?iceTransportPolicy=relay', null)).toBe('relay');
    expect(resolveIceTransportPolicy('?icePolicy=relay', null)).toBe('relay');
    expect(resolveIceTransportPolicy('', 'relay')).toBe('relay');
  });
});

