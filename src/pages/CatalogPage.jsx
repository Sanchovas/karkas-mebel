import { Link, NavLink, useParams, useSearchParams } from 'react-router-dom';
import { catalog } from '#data-adapter';
import { useResource } from '../data/use-resource';
import { catalogPath, readCatalogFilters, writeCatalogFilters } from '../domain/catalog';
import { formatProductCount } from '../domain/format';
import Breadcrumbs from '../ui/Breadcrumbs';
import CatalogFilters from '../ui/CatalogFilters';
import DataStatus from '../ui/DataStatus';
import ProductCard from '../ui/ProductCard';
import NotFoundPage from './NotFoundPage';

function loadResults(search, signal) {
  return catalog.listProducts(new URLSearchParams(search), signal);
}

export default function CatalogPage({ categories }) {
  const { category: categorySlug } = useParams();
  const category = categories.find(({ slug }) => slug === categorySlug);
  if (categorySlug && !category) return <NotFoundPage />;
  return <CatalogListing categories={categories} category={category} />;
}

function CatalogListing({ categories, category }) {
  const [params, setParams] = useSearchParams();
  const filters = readCatalogFilters(params);
  const hasFilters = Boolean(filters.q || filters.material || filters.min || filters.max);
  const preservedSearch = writeCatalogFilters(filters).toString();
  const query = new URLSearchParams(preservedSearch);
  if (category) query.set('category', category.slug);
  const resource = useResource(loadResults, query.toString(), catalog.subscribe);

  const results = resource.data;
  const title = category?.name ?? 'Каталог мебели';

  function applyFilters(values) {
    setParams(writeCatalogFilters({ ...filters, ...values }));
  }

  return (
    <div className="container listing-page catalog-listing">
      <Breadcrumbs trail={category && [{ to: '/catalog', label: 'Каталог' }]} current={category?.name ?? 'Каталог'} />
      <div className="listing-heading">
        <h1>{title}</h1>
        <p>Примеры мебели по индивидуальным размерам. Цены зависят от комплектации.</p>
      </div>
      <nav className="catalog-categories" aria-label="Категории каталога">
        <NavLink end to={{ pathname: '/catalog', search: preservedSearch }}>Все изделия</NavLink>
        {categories.map((item) => (
          <NavLink key={item.id} end to={{ pathname: catalogPath(item), search: preservedSearch }}>{item.name}</NavLink>
        ))}
      </nav>
      <div className="catalog-layout">
        <CatalogFilters {...filters} hasFilters={hasFilters} onApply={applyFilters} resetTo="/catalog" />
        <section className="catalog-results" aria-label="Результаты поиска">
          <div className="results-bar">
            <p role="status">{results && formatProductCount(results.length)}</p>
            <label>
              <span>Сортировка</span>
              <select value={filters.sort} onChange={(event) => applyFilters({ sort: event.target.value })}>
                <option value="newest">Сначала новые</option>
                <option value="price-asc">Сначала дешевле</option>
                <option value="price-desc">Сначала дороже</option>
              </select>
            </label>
          </div>
          {!results ? <DataStatus resource={resource} /> : results.length ? (
            <div className="product-grid catalog-grid">
              {results.map((product) => <ProductCard key={product.id} product={product} />)}
            </div>
          ) : (
            <div className="listing-empty">
              <h2>Изделия не найдены</h2>
              <p>Попробуйте изменить запрос, выбрать другой материал или расширить диапазон стоимости.</p>
              <Link className="button" to="/catalog">Сбросить фильтры</Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
