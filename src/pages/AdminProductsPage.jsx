import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { admin } from '#admin-adapter';
import { adminErrorMessage } from '../data/admin-contract';
import { useResource } from '../data/use-resource';
import { formatRubles } from '../domain/format';
import DataStatus from '../ui/DataStatus';
import { useDemoGeneration } from '../ui/DemoWriteScope';
import Icon from '../ui/Icon';

async function loadProducts() {
  const [products, categories] = await Promise.all([
    admin.listProducts(),
    admin.listCategories(),
  ]);
  return { products, categories };
}

function normalizeText(text) {
  return text.toLocaleLowerCase('ru').replaceAll('ё', 'е');
}

export default function AdminProductsPage() {
  const location = useLocation();
  const generation = useDemoGeneration();
  const resource = useResource(loadProducts, 'products');
  const [items, setItems] = useState(null);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState('');
  const [pendingId, setPendingId] = useState(null);
  const [statusMessage, setStatusMessage] = useState(
    typeof location.state?.notice === 'string' ? location.state.notice : '',
  );
  const [actionError, setActionError] = useState('');

  const products = items ?? resource.data?.products ?? null;
  const categories = resource.data?.categories ?? [];
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));

  async function toggleVisibility(product, visible) {
    if (pendingId) return;
    const previous = products ?? [];
    setPendingId(product.id);
    setActionError('');
    setStatusMessage('');
    setItems(previous.map((item) => (item.id === product.id ? { ...item, visible } : item)));
    try {
      const updated = await admin.updateProduct(product.id, { visible }, { generation });
      setItems((current) => (current ?? []).map((item) => (item.id === updated.id ? updated : item)));
      setStatusMessage(visible
        ? `Товар «${updated.name}» опубликован на сайте.`
        : `Товар «${updated.name}» скрыт с сайта.`);
    } catch (error) {
      setItems(previous);
      setActionError(adminErrorMessage(error, 'Не удалось изменить видимость товара. Повторите попытку.'));
    } finally {
      setPendingId(null);
    }
  }

  let filtered = products ?? [];
  if (products) {
    const words = normalizeText(query).split(/\s+/).filter(Boolean);
    filtered = products.filter((product) => {
      const text = normalizeText(product.name);
      if (categoryFilter && product.categoryId !== categoryFilter) return false;
      if (visibilityFilter === 'visible' && !product.visible) return false;
      if (visibilityFilter === 'hidden' && product.visible) return false;
      return words.every((word) => text.includes(word));
    });
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <p className="eyebrow">Каталог</p>
          <h1 tabIndex={-1}>Товары</h1>
          <p className="admin-lead">
            Цены, размеры, характеристики и видимость товаров.
          </p>
        </div>
        {!admin.readOnly && (
          <div className="tool-actions">
            <Link className="button admin-primary-link" to="/admin/products/new">
              Добавить товар <Icon name="arrow" />
            </Link>
          </div>
        )}
      </div>

      {admin.readOnly && (
        <p className="admin-readonly-note" role="note">
          Демо-режим: товары доступны для просмотра. Редактирование появится на следующем этапе.
        </p>
      )}

      {statusMessage && <p className="admin-success" role="status">{statusMessage}</p>}
      {actionError && <p className="tool-error admin-form-error" role="alert">{actionError}</p>}

      {!products ? (
        <DataStatus resource={resource} />
      ) : (
        <>
          <div className="admin-panel admin-filters" role="search" aria-label="Поиск и фильтры товаров">
            <div className="admin-field">
              <label className="tool-field">
                Поиск по названию
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
            </div>
            <div className="admin-field">
              <label className="tool-field">
                Категория
                <select name="category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                  <option value="">Все категории</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="admin-field">
              <label className="tool-field">
                Видимость
                <select name="visibility" value={visibilityFilter} onChange={(event) => setVisibilityFilter(event.target.value)}>
                  <option value="">Все товары</option>
                  <option value="visible">Опубликованные</option>
                  <option value="hidden">Скрытые</option>
                </select>
              </label>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="listing-empty">
              {products.length === 0 ? 'В каталоге пока нет товаров.' : 'Товары не найдены.'}
            </p>
          ) : (
            <ul className="admin-product-list">
              {filtered.map((product) => {
                const cover = product.images?.[0];
                return (
                  <li key={product.id} className="admin-product-card">
                    <div className="admin-product-cover">
                      {cover
                        ? <img src={cover.src} alt={cover.alt} width="96" height="96" />
                        : <span>Фото пока нет</span>}
                    </div>
                    <div className="admin-product-info">
                      <h2>
                        <Link to={`/admin/products/${product.id}`}>{product.name}</Link>
                      </h2>
                      <p className="admin-meta">
                        {categoryNames.get(product.categoryId) ?? 'Без категории'} · от {formatRubles(product.priceFrom)}
                      </p>
                    </div>
                    <div className="admin-product-actions">
                      <label className="admin-checkbox">
                        <input type="checkbox" checked={product.visible}
                          disabled={admin.readOnly || pendingId === product.id}
                          aria-label={`Показывать «${product.name}» на сайте`}
                          onChange={(event) => toggleVisibility(product, event.target.checked)} />
                        <span>{product.visible ? 'На сайте' : 'Скрыт'}</span>
                      </label>
                      <Link className="tool-secondary admin-small admin-secondary-link"
                        to={`/admin/products/${product.id}`}>
                        {admin.readOnly ? 'Открыть' : 'Редактировать'}
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
