export function pushBoundedRecord<T>(
  records: readonly T[],
  nextItem: T,
  maxSize: number
): T[] {
  if (!Number.isFinite(maxSize) || maxSize <= 0) {
    return [];
  }
  const limit = Math.floor(maxSize);
  const updated = [nextItem, ...records];
  if (updated.length > limit) {
    updated.length = limit;
  }
  return updated;
}

export function mergeBoundedRecords<T>(
  liveNewestFirst: readonly T[],
  hydratedNewestFirst: readonly T[],
  maxSize: number,
  getKey: (item: T) => string
): T[] {
  if (!Number.isFinite(maxSize) || maxSize <= 0) {
    return [];
  }
  const limit = Math.floor(maxSize);
  const seen = new Set<string>();
  const merged: T[] = [];

  for (const source of [liveNewestFirst, hydratedNewestFirst]) {
    for (const item of source) {
      const key = getKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      if (merged.length >= limit) {
        return merged;
      }
    }
  }
  return merged;
}
