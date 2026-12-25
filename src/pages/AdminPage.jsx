import { Link } from 'react-router-dom';
import { admin } from '#admin-adapter';
import { requestTopics } from '../data/requests';
import { formatRequestDate, requestStatuses } from '../domain/admin-requests';
import { useResource } from '../data/use-resource';
import DataStatus from '../ui/DataStatus';
import Icon from '../ui/Icon';

const loadOverview = () => admin.getOverview();

export default function AdminPage() {
  const resource = useResource(loadOverview, 'overview');
  const overview = resource.data;
  const recentRequests = overview?.recentRequests ?? [];

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <p className="eyebrow">Администрирование</p>
          <h1 tabIndex={-1}>Панель управления</h1>
          <p className="admin-lead">
            {admin.readOnly
              ? 'Просмотр демонстрационного каталога и заявок: категории, товары, цены, видимость и обращения.'
              : 'Управление категориями, товарами, ценами, характеристиками, видимостью и заявками на сайте.'}
          </p>
        </div>
        {!admin.readOnly && (
          <div className="tool-actions">
            <Link className="tool-secondary admin-secondary-link" to="/">Открыть сайт</Link>
            <Link className="button admin-primary-link" to="/admin/products/new">
              Добавить товар <Icon name="arrow" />
            </Link>
          </div>
        )}
      </div>

      {!overview ? (
        <DataStatus resource={resource} />
      ) : (
        <>
          {admin.readOnly && (
            <section className="admin-panel admin-demo-panel" aria-labelledby="admin-demo-title">
              <h2 id="admin-demo-title">Открытая демо-админка</h2>
              <p>
                В статическом демо вход не требуется: раздел открыт без пароля и не обращается
                к серверному API. Данные каталога доступны для просмотра.
              </p>
              <p>
                Редактирование каталога, изображений и статусов заявок появится в интерактивном демо
                на следующем этапе.
              </p>
              <div className="tool-actions admin-demo-actions">
                <span className="admin-mode-badge">Демо-режим</span>
                <Link className="tool-secondary admin-secondary-link" to="/admin/products">
                  Открыть товары <Icon name="arrow" />
                </Link>
                <Link className="tool-secondary admin-secondary-link" to="/admin/requests">
                  Открыть заявки <Icon name="arrow" />
                </Link>
                <Link className="tool-secondary admin-secondary-link" to="/catalog">
                  Открыть каталог <Icon name="arrow" />
                </Link>
              </div>
            </section>
          )}

          <dl className="admin-stats" aria-label="Сводка по каталогу и заявкам">
            <div className="admin-stat">
              <dt>Категории</dt>
              <dd>{overview.counts.categories}</dd>
            </div>
            <div className="admin-stat">
              <dt>Товары всего</dt>
              <dd>{overview.counts.products}</dd>
            </div>
            <div className="admin-stat">
              <dt>Опубликовано</dt>
              <dd>{overview.counts.visibleProducts}</dd>
            </div>
            <div className="admin-stat">
              <dt>Скрыто</dt>
              <dd>{overview.counts.hiddenProducts}</dd>
            </div>
            <div className="admin-stat">
              <dt>Заявки всего</dt>
              <dd>{overview.counts.requests}</dd>
            </div>
            <div className="admin-stat">
              <dt>Новые заявки</dt>
              <dd>{overview.counts.newRequests}</dd>
            </div>
          </dl>

          <section className="admin-panel admin-form-section" aria-labelledby="admin-recent-requests-title">
            <div className="admin-section-head">
              <h2 id="admin-recent-requests-title">Последние заявки</h2>
              <Link className="tool-secondary admin-small admin-secondary-link" to="/admin/requests">
                Все заявки
              </Link>
            </div>
            {recentRequests.length > 0 ? (
              <ul className="admin-request-list admin-request-list-compact">
                {recentRequests.map((item) => (
                  <li key={item.id} className="admin-request-card">
                    <div className="admin-request-info">
                      <h3>
                        <Link to={`/admin/requests/${item.id}`}>
                          {item.productName || 'Без изделия'}
                        </Link>
                      </h3>
                      <p className="admin-meta">
                        {requestTopics[item.topic] ?? 'Обращение'} · {formatRequestDate(item.createdAt)}
                      </p>
                    </div>
                    <span className={`admin-status admin-status-${item.status}`}>
                      {requestStatuses[item.status] ?? item.status}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="admin-hint">Заявок пока нет.</p>
            )}
          </section>

          <section className="admin-panel admin-form-section" aria-labelledby="admin-sections-title">
            <h2 id="admin-sections-title">Разделы каталога</h2>
            <div className="admin-section-links">
              <Link className="admin-section-link" to="/admin/products">
                <strong>Товары</strong>
                <span>Цены, размеры, характеристики и видимость товаров на сайте.</span>
              </Link>
              <Link className="admin-section-link" to="/admin/categories">
                <strong>Категории</strong>
                <span>Названия, адреса страниц и порядок категорий в каталоге.</span>
              </Link>
              <Link className="admin-section-link" to="/admin/requests">
                <strong>Заявки</strong>
                <span>Обращения с сайта, снимки изделий и смет, статусы обработки.</span>
              </Link>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
