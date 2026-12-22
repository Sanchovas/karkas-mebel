import { Link } from 'react-router-dom';
import { productPath } from '../domain/catalog';
import { formatRubles } from '../domain/format';
import FavoriteButton from './FavoriteButton';
import Icon from './Icon';

export default function ProductCard({ product, onRemoveFavorite }) {
  const image = product.images[0];
  return (
    <article className="product-card">
      {image ? (
        <img src={image.src} alt={image.alt} width={image.width} height={image.height}
          loading="lazy" decoding="async" />
      ) : <div className="product-no-photo">Фото пока нет</div>}
      <FavoriteButton product={product} onRemove={onRemoveFavorite} />
      <div className="product-details">
        <h3><Link className="product-card-link" to={productPath(product)}>{product.name}</Link></h3>
        <p>{product.description}</p>
        <div className="product-meta">
          <span className="product-price">от {formatRubles(product.priceFrom)}</span>
          <Icon name="arrow" />
        </div>
      </div>
    </article>
  );
}
