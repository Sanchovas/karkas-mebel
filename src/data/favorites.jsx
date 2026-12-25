import { createContext, useContext, useEffect, useState } from 'react';
import { storedFavoriteIds, toggleFavoriteId, visibleFavoriteIds } from './favorites-storage';

const FavoritesContext = createContext(null);
const storageKey = `karkas:favorites:${import.meta.env.MODE}`;

function readFavorites() {
  try {
    return storedFavoriteIds(JSON.parse(window.localStorage.getItem(storageKey)));
  } catch {
    return [];
  }
}

export function FavoritesProvider({ products, children }) {
  const [storedIds, setStoredIds] = useState(readFavorites);
  const ids = visibleFavoriteIds(storedIds, products);
  const serializedIds = JSON.stringify(ids);

  useEffect(() => {
    if (!products) return;
    try {
      window.localStorage.setItem(storageKey, serializedIds);
    } catch {
      // Saving may be disabled in the current browser.
    }
  }, [serializedIds, products]);

  useEffect(() => {
    function syncFavorites(event) {
      if (event.key === storageKey || event.key === null) setStoredIds(readFavorites());
    }
    window.addEventListener('storage', syncFavorites);
    return () => window.removeEventListener('storage', syncFavorites);
  }, []);

  function toggle(id) {
    setStoredIds((current) => toggleFavoriteId(current, id, products));
  }

  function clear() {
    setStoredIds([]);
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Saving may be disabled in the current browser.
    }
  }

  return <FavoritesContext.Provider value={{ ids, toggle, clear }}>{children}</FavoritesContext.Provider>;
}

export function useFavorites() {
  return useContext(FavoritesContext);
}
