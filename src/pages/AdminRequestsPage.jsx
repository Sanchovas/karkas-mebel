import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { admin } from '#admin-adapter';
import { adminErrorMessage } from '../data/admin-contract';
import { requestTopics } from '../data/requests';
import {
  adminRequestLimits,
  formatRequestDate,
  requestStatuses,
} from '../domain/admin-requests';

const pageSize = adminRequestLimits.limitDefault;

function buildQuery({ status, topic, cursor }) {
  return {
    limit: pageSize,
    ...(cursor ? { cursor } : {}),
    ...(status ? { status } : {}),
    ...(topic ? { topic } : {}),
  };
}

export default function AdminRequestsPage() {
  const [statusFilter, setStatusFilter] = useState('');
  const [topicFilter, setTopicFilter] = useState('');
  const [items, setItems] = useState(null);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState(null);
  const [error, setError] = useState('');
  const [moreError, setMoreError] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const mountedRef = useRef(true);
  const moreControllerRef = useRef(null);
  const refreshControllerRef = useRef(null);
  const morePendingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      moreControllerRef.current?.abort();
      refreshControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    morePendingRef.current = false;
    refreshControllerRef.current?.abort();
    refreshControllerRef.current = null;
    setItems(null);
    setTotal(0);
    setNextCursor(null);
    setError('');
    setMoreError('');
    setRefreshError('');
    setLoadingMore(false);
    setRefreshing(false);

    admin.listRequests(
      buildQuery({ status: statusFilter, topic: topicFilter }),
      controller.signal,
    ).then((page) => {
      if (controller.signal.aborted) return;
      setItems(page.items);
      setTotal(page.total);
      setNextCursor(page.nextCursor);
    }).catch((loadError) => {
      if (controller.signal.aborted || loadError?.name === 'AbortError') return;
      setError(adminErrorMessage(loadError, 'Не удалось загрузить заявки. Повторите попытку.'));
    });

    return () => controller.abort();
  }, [statusFilter, topicFilter, attempt]);

  async function loadMore() {
    if (loadingMore || morePendingRef.current || !items || !nextCursor) return;
    morePendingRef.current = true;
    setLoadingMore(true);
    setMoreError('');
    const controller = new AbortController();
    moreControllerRef.current = controller;
    try {
      const page = await admin.listRequests(buildQuery({
        status: statusFilter,
        topic: topicFilter,
        cursor: nextCursor,
      }), controller.signal);
      if (controller.signal.aborted) return;
      setItems((current) => {
        const existing = current ?? [];
        const seen = new Set(existing.map((item) => item.id));
        return [...existing, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(page.nextCursor);
      setTotal(page.total);
    } catch (loadError) {
      if (controller.signal.aborted || loadError?.name === 'AbortError') return;
      setMoreError(adminErrorMessage(
        loadError,
        'Не удалось загрузить следующие заявки. Повторите попытку.',
      ));
    } finally {
      if (moreControllerRef.current === controller) moreControllerRef.current = null;
      morePendingRef.current = false;
      if (!controller.signal.aborted && mountedRef.current) setLoadingMore(false);
    }
  }

  async function refresh() {
    if (refreshing) return;
    moreControllerRef.current?.abort();
    moreControllerRef.current = null;
    morePendingRef.current = false;
    setLoadingMore(false);
    setMoreError('');
    setRefreshError('');
    const controller = new AbortController();
    refreshControllerRef.current = controller;
    setRefreshing(true);
    try {
      const page = await admin.listRequests(
        buildQuery({ status: statusFilter, topic: topicFilter }),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setItems(page.items);
      setTotal(page.total);
      setNextCursor(page.nextCursor);
    } catch (loadError) {
      if (controller.signal.aborted || loadError?.name === 'AbortError') return;
      setRefreshError(adminErrorMessage(
        loadError,
        'Не удалось обновить заявки. Повторите попытку.',
      ));
    } finally {
      if (refreshControllerRef.current === controller) refreshControllerRef.current = null;
      if (!controller.signal.aborted && mountedRef.current) setRefreshing(false);
    }
  }

  const filtered = Boolean(statusFilter || topicFilter);
  const emptyMessage = filtered
    ? 'Заявок по выбранным условиям нет.'
    : admin.readOnly
      ? 'В демо-режиме заявок нет.'
      : 'Заявок пока нет.';

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <p className="eyebrow">Обращения</p>
          <h1 tabIndex={-1}>Заявки</h1>
          <p className="admin-lead">
            Новые заявки сверху. Откройте карточку, чтобы посмотреть детали и изменить статус.
          </p>
        </div>
        <button type="button" className="tool-secondary" onClick={refresh}
          disabled={refreshing || !items}>
          {refreshing ? 'Обновляем…' : 'Обновить'}
        </button>
      </div>

      {admin.readOnly && (
        <p className="admin-readonly-note" role="note">
          Демо-режим: заявки доступны только для просмотра и в демо не сохраняются.
          Редактирование появится на следующем этапе.
        </p>
      )}

      <div className="admin-panel admin-filters" role="search" aria-label="Фильтры заявок">
        <div className="admin-field">
          <label className="tool-field">
            Статус
            <select name="status" value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">Все статусы</option>
              {Object.entries(requestStatuses).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="admin-field">
          <label className="tool-field">
            Тема обращения
            <select name="topic" value={topicFilter}
              onChange={(event) => setTopicFilter(event.target.value)}>
              <option value="">Все темы</option>
              {Object.entries(requestTopics).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {refreshError && <p className="tool-error admin-form-error" role="alert">{refreshError}</p>}

      {error ? (
        <div className="listing-empty">
          <p role="alert">{error}</p>
          <button type="button" className="button" onClick={() => setAttempt((value) => value + 1)}>
            Повторить
          </button>
        </div>
      ) : !items ? (
        <p role="status">Загрузка…</p>
      ) : items.length === 0 ? (
        <p className="listing-empty">{emptyMessage}</p>
      ) : (
        <>
          <p className="admin-meta" role="status">Найдено заявок: {total}</p>
          <ul className="admin-request-list">
            {items.map((item) => (
              <li key={item.id} className="admin-request-card">
                <div className="admin-request-info">
                  <h2>
                    <Link to={`/admin/requests/${item.id}`}>
                      {item.productName || 'Без изделия'}
                    </Link>
                  </h2>
                  <p className="admin-meta">
                    {requestTopics[item.topic] ?? 'Обращение'} · {formatRequestDate(item.createdAt)}
                  </p>
                </div>
                <span className={`admin-status admin-status-${item.status}`}>
                  {requestStatuses[item.status] ?? item.status}
                </span>
                <Link className="tool-secondary admin-small admin-secondary-link"
                  to={`/admin/requests/${item.id}`}>
                  Открыть
                </Link>
              </li>
            ))}
          </ul>
          {nextCursor && (
            <div className="admin-more">
              {moreError && <p className="tool-error admin-form-error" role="alert">{moreError}</p>}
              <button type="button" className="tool-secondary admin-more-button"
                disabled={loadingMore} onClick={loadMore}>
                {loadingMore ? 'Загружаем…' : 'Показать ещё'}
              </button>
              <p className="admin-meta">Показано {items.length} из {total}.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
