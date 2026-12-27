/**
 * Every tag of a stored placeholder schema. Loop tags are kept as columns of
 * one TABLE entry and returned dotted, e.g. "buruh.nama".
 */
export function templatePlaceholderKeys(schema: unknown): string[] {
  const placeholders = (Array.isArray(schema) ? schema : []) as Array<{
    key: string;
    columns?: Array<{ key: string }>;
  }>;
  return Array.from(
    new Set(placeholders.flatMap((p) => [p.key, ...(p.columns ?? []).map((c) => `${p.key}.${c.key}`)])),
  );
}
