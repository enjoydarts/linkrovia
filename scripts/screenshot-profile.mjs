const names = [
  'LINKROVIA_SCREENSHOTS_BUCKET',
  'LINKROVIA_SCREENSHOTS_QUEUE',
  'LINKROVIA_SCREENSHOTS_DLQ',
];

/** @param {Record<string, string | undefined>} env */
export function screenshotProfile(env) {
  const [bucket, queue, dlq] = names.map((name) => env[name]?.trim());
  if (!bucket && !queue && !dlq) return null;
  if (
    !bucket ||
    !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
    !queue ||
    !/^[a-z0-9][a-z0-9-]{0,62}$/.test(queue) ||
    !dlq ||
    !/^[a-z0-9][a-z0-9-]{0,62}$/.test(dlq) ||
    queue === dlq
  ) {
    throw new Error(
      `Set ${names.join(', ')} to a private R2 bucket and two distinct Queue names.`,
    );
  }
  return { bucket, queue, dlq };
}
