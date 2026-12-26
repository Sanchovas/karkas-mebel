import { useFavorites } from '../data/favorites';
import Icon from './Icon';

export default function FavoriteButton({ product, onRemove }) {
  const { ids, toggle } = useFavorites();
  const saved = ids.includes(product.id);

  return (
    <button className="favorite-button" type="button" aria-pressed={saved}
      aria-label={`Избранное — ${product.name}`} onClick={() => {
        toggle(product.id);
        if (saved) onRemove?.();
      }}>
      <Icon name="heart" />
    </button>
  );
}
