import { createContext, useContext, useEffect, useState } from 'react';

const FavoritesContext = createContext(null);
const storageKey = `karkas:favorites:${import.meta.env.MODE}`;

function validIds(ids, products) {
  if (!Array.isArray(ids)) return [];
  const visibleIds = new Set(products.map(({ id }) => id));
  return [...new Set(ids.filter((id) => visibleIds.has(id)))];
}

function readFavorites(products) {
  try {
    return validIds(JSON.parse(window.localStorage.getItem(storageKey)), products);
  } catch {
    return [];
  }
}

export function FavoritesProvider({ products, children }) {
  const [storedIds, setStoredIds] = useState(() => readFavorites(products));
  const ids = validIds(storedIds, products);
  const serializedIds = JSON.stringify(ids);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, serializedIds);
    } catch {
      // Saving may be disabled in the current browser.
    }
  }, [serializedIds]);

  useEffect(() => {
    function syncFavorites(event) {
      if (event.key === storageKey || event.key === null) setStoredIds(readFavorites(products));
    }
    window.addEventListener('storage', syncFavorites);
    return () => window.removeEventListener('storage', syncFavorites);
  }, [products]);

  function toggle(id) {
    setStoredIds((current) => current.includes(id)
      ? current.filter((savedId) => savedId !== id)
      : validIds([...current, id], products));
  }

  return <FavoritesContext.Provider value={{ ids, toggle }}>{children}</FavoritesContext.Provider>;
}

export function useFavorites() {
  return useContext(FavoritesContext);
}
