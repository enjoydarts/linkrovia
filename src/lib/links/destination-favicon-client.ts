import { isPublicHostname } from './public-hostname';

export function destinationFaviconUrl(
  destination: string,
  enabled: boolean,
): string | null {
  if (!enabled) return null;
  const authority = /^https:\/\/([^/?#]+)/i.exec(destination)?.[1];
  if (!authority || !/^[^@\s%:\\\[\]]+(?::443)?$/u.test(authority)) return null;

  try {
    const hostname = new URL(`https://${authority}`).hostname.replace(
      /\.$/,
      '',
    );
    if (!isPublicHostname(hostname)) return null;
    return `https://a.favicon.im/${hostname}?throw-error-on-404=true`;
  } catch {
    return null;
  }
}
