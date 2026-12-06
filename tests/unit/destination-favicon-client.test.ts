import { describe, expect, it } from 'vitest';
import { destinationFaviconUrl } from '../../src/lib/links/destination-favicon-client';

describe('destination icon URL', () => {
  it('reuses the CDN URL for every destination on the same host', () => {
    const url = destinationFaviconUrl(
      'https://Icons.Example.Com./account?token=private#member',
      true,
    );
    expect(url).toBe(
      'https://a.favicon.im/icons.example.com?throw-error-on-404=true',
    );
    expect(destinationFaviconUrl('https://icons.example.com/other', true)).toBe(
      url,
    );
    expect(
      destinationFaviconUrl('https://other.example.com/other', true),
    ).not.toBe(url);
  });

  it.each([
    'https://@icons.example.com/',
    'https://user:password@icons.example.com/account',
    'https://127.0.0.1/private',
    'https://[::1]/private',
    'https://example.local/',
    'https://example.internal/',
    'https://icons.example.com:8443/',
    'data:image/png;base64,AAAA',
  ])('skips destinations excluded by the icon policy (%s)', (destination) => {
    expect(destinationFaviconUrl(destination, true)).toBeNull();
  });

  it('returns no source while destination icons are disabled', () => {
    expect(destinationFaviconUrl('https://example.com/', false)).toBeNull();
  });
});
