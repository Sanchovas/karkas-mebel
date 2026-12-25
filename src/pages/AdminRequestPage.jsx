import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { admin } from '#admin-adapter';
import { adminErrorMessage } from '../data/admin-contract';
import { requestTopics } from '../data/requests';
import { materials } from '../domain/catalog';
import {
  additionalOptions,
  facades,
  furnitureTypes,
  interiors,
} from '../domain/estimate';
import { formatRubles } from '../domain/format';
import { formatRequestDate, requestStatuses } from '../domain/admin-requests';
import { useDemoGeneration } from '../ui/DemoWriteScope';

function dimensionsText(dimensions) {
  const values = [dimensions?.width, dimensions?.height, dimensions?.depth];
  if (!values.every(Number.isFinite)) return '—';
  return `${values[0]} × ${values[1]} × ${values[2]} мм`;
}

function configurationLabels(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    type: furnitureTypes[value.type]?.name ?? value.type ?? '—',
    facade: facades[value.facade]?.name ?? value.facade ?? '—',
    interior: interiors[value.interior]?.name ?? value.interior ?? '—',
  };
}

export default function AdminRequestPage() {
  const { id } = useParams();
  const demoGeneration = useDemoGeneration();
  const [request, setRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [statusDraft, setStatusDraft] = useState('');
  const [statusPending, setStatusPending] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [statusError, setStatusError] = useState('');
  const mountedRef = useRef(true);
  const pendingRef = useRef(false);
  const generationRef = useRef(0);
  const idRef = useRef(id);
  idRef.current = id;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    const generation = ++generationRef.current;
    const controller = new AbortController();
    setRequest(null);
    setLoading(true);
    setLoadError('');
    setStatusMessage('');
    setStatusError('');
    setStatusPending(false);
    pendingRef.current = false;

    admin.getRequest(id, controller.signal).then((data) => {
      if (controller.signal.aborted || generation !== generationRef.current) return;
      setRequest(data);
      setStatusDraft(data.status);
      setLoading(false);
    }).catch((error) => {
      if (controller.signal.aborted || error?.name === 'AbortError'
          || generation !== generationRef.current) return;
      setLoadError(adminErrorMessage(error, 'Не удалось загрузить заявку. Повторите попытку.'));
      setLoading(false);
    });

    return () => controller.abort();
  }, [id, attempt]);

  async function saveStatus(event) {
    event.preventDefault();
    if (!request || pendingRef.current || admin.readOnly || statusDraft === request.status) return;
    const generation = generationRef.current;
    const requestId = request.id;
    pendingRef.current = true;
    setStatusPending(true);
    setStatusMessage('');
    setStatusError('');
    try {
      const updated = await admin.updateRequestStatus(requestId, statusDraft, { generation: demoGeneration });
      if (!mountedRef.current || generation !== generationRef.current || idRef.current !== requestId) return;
      setRequest(updated);
      setStatusDraft(updated.status);
      setStatusMessage('Статус заявки сохранён.');
    } catch (error) {
      if (!mountedRef.current || generation !== generationRef.current || idRef.current !== requestId) return;
      setStatusDraft(request.status);
      setStatusError(adminErrorMessage(error, 'Не удалось сохранить статус заявки. Повторите попытку.'));
    } finally {
      if (generation === generationRef.current) {
        pendingRef.current = false;
        if (mountedRef.current) setStatusPending(false);
      }
    }
  }

  if (loading || !request) {
    return (
      <div className="admin-page">
        <div className="admin-page-head">
          <div>
            <Link className="admin-back-link" to="/admin/requests">К списку заявок</Link>
            <p className="eyebrow">Обращение</p>
            <h1 tabIndex={-1}>Заявка</h1>
          </div>
        </div>
        {loadError ? (
          <div className="listing-empty">
            <p role="alert">{loadError}</p>
            <button type="button" className="button" onClick={() => setAttempt((value) => value + 1)}>
              Повторить
            </button>
          </div>
        ) : (
          <p role="status">Загрузка заявки…</p>
        )}
      </div>
    );
  }

  const { product, calculation } = request;
  const configuration = request.configuration ?? calculation?.input ?? null;
  const configurationText = configurationLabels(configuration);
  const productMaterials = Array.isArray(product?.materialCodes)
    ? product.materialCodes.map((code) => materials[code] ?? code)
    : [];
  const specifications = Array.isArray(product?.specifications) ? product.specifications : [];
  const estimate = calculation?.estimate && typeof calculation.estimate === 'object'
    ? calculation.estimate
    : null;
  const estimateLines = Array.isArray(estimate?.lines) ? estimate.lines : [];
  const estimateOptions = Array.isArray(calculation?.input?.options)
    ? calculation.input.options.map((code) => additionalOptions[code] ?? code)
    : [];

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <Link className="admin-back-link" to="/admin/requests">К списку заявок</Link>
          <p className="eyebrow">Обращение</p>
          <h1 tabIndex={-1}>Заявка</h1>
          <p className="admin-lead">
            Снимок изделия, комплектации и расчёта на момент отправки. Меняется только статус.
          </p>
        </div>
      </div>

      {admin.readOnly && (
        <p className="admin-readonly-note" role="note">
          Демо-режим: карточка заявки доступна только для просмотра.
        </p>
      )}

      <section className="admin-panel admin-form-section" aria-labelledby="request-status-title">
        <div className="admin-section-head">
          <h2 id="request-status-title">Статус заявки</h2>
          <span className={`admin-status admin-status-${request.status}`}>
            {requestStatuses[request.status] ?? request.status}
          </span>
        </div>

        {admin.readOnly ? (
          <p className="admin-hint">В демо-режиме статус заявки изменить нельзя.</p>
        ) : (
          <form className="admin-status-form" onSubmit={saveStatus} aria-busy={statusPending}>
            <div className="admin-field">
              <label className="tool-field">
                Статус
                <select name="request-status" value={statusDraft} disabled={statusPending}
                  onChange={(event) => {
                    setStatusDraft(event.target.value);
                    setStatusMessage('');
                    setStatusError('');
                  }}>
                  {Object.entries(requestStatuses).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
            </div>
            <button type="submit" className="button admin-small"
              disabled={statusPending || statusDraft === request.status}>
              {statusPending ? 'Сохраняем…' : 'Сохранить статус'}
            </button>
          </form>
        )}
        {statusMessage && <p className="admin-success" role="status">{statusMessage}</p>}
        {statusError && <p className="tool-error admin-form-error" role="alert">{statusError}</p>}
      </section>

      <section className="admin-panel admin-form-section" aria-labelledby="request-main-title">
        <div className="admin-section-head">
          <h2 id="request-main-title">Основное</h2>
        </div>
        <dl className="admin-detail-list">
          <div>
            <dt>Тема обращения</dt>
            <dd>{requestTopics[request.topic] ?? 'Обращение'}</dd>
          </div>
          <div>
            <dt>Создана</dt>
            <dd>{formatRequestDate(request.createdAt)}</dd>
          </div>
          <div>
            <dt>Обновлена</dt>
            <dd>{formatRequestDate(request.updatedAt)}</dd>
          </div>
          <div>
            <dt>Контакт</dt>
            <dd>{request.contact?.id ?? '—'}</dd>
          </div>
        </dl>
        <p className="admin-hint">
          Контакт тестовый: сообщения не отправляются.
        </p>
      </section>

      <section className="admin-panel admin-form-section" aria-labelledby="request-product-title">
        <div className="admin-section-head">
          <h2 id="request-product-title">Изделие из заявки</h2>
          <span className="admin-meta">Снимок на момент оформления</span>
        </div>
        {product ? (
          <>
            <h3 className="admin-detail-name">{product.name || 'Без названия'}</h3>
            <dl className="admin-detail-list">
              <div>
                <dt>Габариты</dt>
                <dd>{dimensionsText(product.dimensions)}</dd>
              </div>
              <div>
                <dt>Материалы</dt>
                <dd>{productMaterials.length > 0 ? productMaterials.join(', ') : 'Не указаны'}</dd>
              </div>
            </dl>
            {specifications.length > 0 ? (
              <div>
                <h3>Характеристики</h3>
                <dl className="admin-detail-list">
                  {specifications.map((item, index) => (
                    <div key={`${item.name}-${index}`}>
                      <dt>{item.name}</dt>
                      <dd>{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : (
              <p className="admin-hint">Характеристики не указаны.</p>
            )}
            <p className="admin-hint">
              Снимок сохраняется при оформлении заявки и не меняется, даже если товар скрыт или удалён.
            </p>
          </>
        ) : (
          <p className="admin-hint">В заявке не выбрано изделие — без изделия.</p>
        )}
      </section>

      <section className="admin-panel admin-form-section" aria-labelledby="request-config-title">
        <h2 id="request-config-title">Конфигурация</h2>
        {configurationText ? (
          <dl className="admin-detail-list">
            <div>
              <dt>Тип мебели</dt>
              <dd>{configurationText.type}</dd>
            </div>
            <div>
              <dt>Фасад</dt>
              <dd>{configurationText.facade}</dd>
            </div>
            <div>
              <dt>Наполнение</dt>
              <dd>{configurationText.interior}</dd>
            </div>
          </dl>
        ) : (
          <p className="admin-hint">Конфигурация в заявке не указана.</p>
        )}
      </section>

      <section className="admin-panel admin-form-section" aria-labelledby="request-estimate-title">
        <h2 id="request-estimate-title">Смета</h2>
        {calculation && estimate ? (
          <>
            <dl className="admin-detail-list">
              <div>
                <dt>Размеры для расчёта</dt>
                <dd>{dimensionsText(calculation.input?.dimensions)}</dd>
              </div>
              <div>
                <dt>Дополнительные опции</dt>
                <dd>{estimateOptions.length > 0 ? estimateOptions.join(', ') : 'Не выбраны'}</dd>
              </div>
            </dl>
            {estimateLines.length > 0 && (
              <ul className="admin-estimate-lines" aria-label="Строки сметы">
                {estimateLines.map((line, index) => (
                  <li key={`${line.code ?? 'line'}-${index}`}>
                    <span>{line.name}</span>
                    <strong>{formatRubles(line.amount)}</strong>
                  </li>
                ))}
              </ul>
            )}
            <p className="admin-estimate-total">
              <span>Предварительный итог</span>
              <strong>{formatRubles(estimate.total)}</strong>
            </p>
            {Number.isFinite(estimate.workingDays) && (
              <p className="admin-meta">
                Ориентировочный срок изготовления: {estimate.workingDays} раб. дн.
              </p>
            )}
            <p className="admin-hint">
              Расчёт предварительный: итоговая стоимость и сроки подтверждаются после замера.
            </p>
          </>
        ) : (
          <p className="admin-hint">Для этой заявки расчёт стоимости не выполнялся.</p>
        )}
      </section>
    </div>
  );
}
