import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useFavorites } from '../data/favorites';
import { formatProductCount } from '../domain/format';
import Breadcrumbs from '../ui/Breadcrumbs';
import ProductCard from '../ui/ProductCard';

export default function FavoritesPage({ products }) {
  const { ids } = useFavorites();
  const heading = useRef(null);
  const saved = products.filter(({ id }) => ids.includes(id));

  return (
    <div className="container listing-page">
      <Breadcrumbs current="Избранное" />
      <div className="listing-heading">
        <h1 ref={heading} tabIndex={-1}>Избранное</h1>
        <p role="status">{formatProductCount(saved.length)}</p>
      </div>
      {saved.length ? (
        <div className="product-grid">
          {saved.map((product) => (
            <ProductCard key={product.id} product={product} onRemoveFavorite={() => heading.current.focus()} />
          ))}
        </div>
      ) : (
        <section className="listing-empty">
          <h2>Здесь пока пусто</h2>
          <p>Отметьте понравившиеся изделия сердцем, чтобы вернуться к ним позже.</p>
          <Link className="button" to="/catalog">Перейти в каталог</Link>
        </section>
      )}
    </div>
  );
}
