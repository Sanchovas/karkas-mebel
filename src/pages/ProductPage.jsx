import { Link, useParams } from 'react-router-dom';
import { productSnapshot, projectPath } from '../data/project-flow';
import { catalogPath } from '../domain/catalog';
import { formatRubles } from '../domain/format';
import Breadcrumbs from '../ui/Breadcrumbs';
import FavoriteButton from '../ui/FavoriteButton';
import ProductCard from '../ui/ProductCard';
import ProductGallery from '../ui/ProductGallery';
import NotFoundPage from './NotFoundPage';

export default function ProductPage({ products, categories }) {
  const { slug } = useParams();
  const product = products.find((item) => item.slug === slug);
  if (!product) return <NotFoundPage />;

  const category = categories.find(({ id }) => id === product.categoryId);
  const related = products.filter(({ id, categoryId }) => id !== product.id && categoryId === product.categoryId).slice(0, 3);
  const trail = [{ to: '/catalog', label: 'Каталог' }];
  if (category) trail.push({ to: catalogPath(category), label: category.name });

  return (
    <div className="container listing-page">
      <Breadcrumbs trail={trail} current={product.name} />
      <article className="product-page" aria-labelledby="product-heading">
        <ProductGallery key={product.id} images={product.images} />
        <div className="product-summary">
          <h1 id="product-heading">{product.name}</h1>
          <p className="product-description">{product.description}</p>
          <div className="product-cost">
            <p>от {formatRubles(product.priceFrom)}</p>
            <span>Ориентир для показанной комплектации</span>
          </div>
          <div className="product-actions">
            <Link className="button" to={projectPath('/calculator', product)}>Рассчитать стоимость</Link>
            <Link className="tool-secondary" to={projectPath('/contacts', product)}
              state={{ product: productSnapshot(product) }}>Оставить заявку</Link>
            <FavoriteButton product={product} showLabel />
          </div>
          <section aria-labelledby="product-specifications">
            <h2 id="product-specifications">Характеристики</h2>
            <dl className="product-specs">
              <div><dt>Габариты</dt><dd>{product.dimensions.width} × {product.dimensions.height} × {product.dimensions.depth} мм
                <small>Ширина × высота × глубина</small></dd></div>
              {product.specifications.map(({ name, value }) => (
                <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </section>
        </div>
      </article>
      {related.length > 0 && (
        <section className="related-products" aria-labelledby="related-products">
          <h2 id="related-products">Похожие изделия</h2>
          <div className={related.length === 1 ? 'related-single' : 'product-grid'}>
            {related.map((item) => <ProductCard key={item.id} product={item} />)}
          </div>
        </section>
      )}
    </div>
  );
}
