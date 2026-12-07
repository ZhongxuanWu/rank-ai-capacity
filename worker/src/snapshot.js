// A catalog expansion must invalidate saved rankings even when no new votes arrive.
export function snapshotMatchesCatalog(body, validIds) {
  try {
    const { features } = JSON.parse(body);
    if (!Array.isArray(features) || features.length !== validIds.size) return false;
    const ids = new Set(features.map((feature) => feature.id));
    return ids.size === validIds.size && [...ids].every((id) => validIds.has(id));
  } catch {
    return false;
  }
}
