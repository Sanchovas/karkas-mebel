export function storedFavoriteIds(ids) {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id) => typeof id === 'string'))];
}

export function visibleFavoriteIds(ids, products) {
  if (!products) return [];
  const visibleIds = new Set(products.map(({ id }) => id));
  return storedFavoriteIds(ids).filter((id) => visibleIds.has(id));
}

export function toggleFavoriteId(ids, id, products) {
  const current = storedFavoriteIds(ids);
  if (current.includes(id)) {
    const next = current.filter((savedId) => savedId !== id);
    return products ? visibleFavoriteIds(next, products) : next;
  }
  const next = [...current, id];
  return products ? visibleFavoriteIds(next, products) : next;
}
