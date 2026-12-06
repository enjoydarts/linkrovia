const localSuffixes = new Set([
  'arpa',
  'corp',
  'example',
  'home',
  'internal',
  'invalid',
  'lan',
  'linklocal',
  'local',
  'localdomain',
  'localhost',
  'onion',
  'test',
]);

export function isPublicHostname(hostname: string) {
  if (hostname.length > 253) return false;
  const labels = hostname.split('.');
  const extension = labels.at(-1) ?? '';
  return (
    labels.length >= 2 &&
    /[a-z]/.test(extension) &&
    !localSuffixes.has(extension) &&
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  );
}
