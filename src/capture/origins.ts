export function originPatternsForUrls(urls: string[]): string[] {
  const origins = new Set<string>();
  for (const rawUrl of urls) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      if (url.username || url.password) continue;
      origins.add(`${url.protocol}//${url.hostname}/*`);
    } catch {
      // Ignore malformed URLs; capture validation rejects them separately.
    }
  }
  return [...origins].sort();
}
