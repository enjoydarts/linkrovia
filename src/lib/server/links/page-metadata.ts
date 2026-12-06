import { dev } from '$app/env';
import { isPublicHostname } from '../../links/public-hostname';

export type PageMetadata = { title: string; description: string };
export type ReadPageMetadata = (
  destination: string,
) => Promise<PageMetadata | null>;

export function canReadPageMetadata(
  url: URL,
  env: { LINKROVIA_PUBLIC_FETCH_HOSTED?: string },
): boolean {
  // Local workerd does not enforce hosted Workers' public fetch routing.
  return (
    !dev &&
    env.LINKROVIA_PUBLIC_FETCH_HOSTED === '1' &&
    url.protocol === 'https:' &&
    isPublicHostname(url.hostname) &&
    typeof Cloudflare !== 'undefined' &&
    Cloudflare.compatibilityFlags.global_fetch_strictly_public === true
  );
}
