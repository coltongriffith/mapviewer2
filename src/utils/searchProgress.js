// What a registry search says while it runs. Registries answer a small holder in a
// second or two, but a large holder (thousands of claims, fetched page by page)
// can take 20-60 s, and a greyed-out button alone reads as broken.
export function searchProgressMessage(seconds, { registry, query, mode } = {}) {
  const what = mode === 'number' ? 'claim numbers' : query ? `“${query}”` : 'claims';
  const where = registry ? `the ${registry} registry` : 'the registry';
  if (seconds < 4) return { text: `Searching ${where} for ${what}…`, slow: false };
  if (seconds < 20) {
    return { text: `Still searching ${where}. Large holders can have thousands of claims, so this can take up to a minute.`, slow: true };
  }
  return { text: `Still working: a big result is loading from ${where}. Hold on, it usually finishes within a minute.`, slow: true };
}
