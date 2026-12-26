import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { admin } from '#admin-adapter';
import { clearAdminDraft, readAdminDraft, writeAdminDraft } from '../data/admin-drafts';
import { adminErrorMessage } from '../data/admin-contract';
import { useResource } from '../data/use-resource';
import { useUnsavedChanges } from '../data/unsaved-changes';
import { adminLimits, validateProductFields } from '../domain/admin-catalog';
import { materials } from '../domain/catalog';
import AdminProductImages from '../ui/AdminProductImages';
import DataStatus from '../ui/DataStatus';
import { useDemoGeneration } from '../ui/DemoWriteScope';

async function loadEditorData(key) {
  if (key === 'new') return { product: null, categories: await admin.listCategories() };
  const [product, categories] = await Promise.all([
    admin.getProduct(key),
    admin.listCategories(),
  ]);
  return { product, categories };
}

function numberOrRaw(value) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!/^\d+$/.test(trimmed)) return trimmed;
  const number = Number(trimmed);
  return Number.isSafeInteger(number) ? number : trimmed;
}

function toFormState(product) {
  return {
    name: product?.name ?? '',
    slug: product?.slug ?? '',
    categoryId: product?.categoryId ?? '',
    description: product?.description ?? '',
    priceFrom: product?.priceFrom === undefined ? '' : String(product.priceFrom),
    width: product?.dimensions ? String(product.dimensions.width) : '',
    height: product?.dimensions ? String(product.dimensions.height) : '',
    depth: product?.dimensions ? String(product.dimensions.depth) : '',
    materialCodes: product?.materialCodes ? [...product.materialCodes] : [],
    specifications: product?.specifications
      ? product.specifications.map(({ name, value }) => ({ name, value }))
      : [],
    visible: product?.visible ?? false,
  };
}

function withDefaultCategory(state, categories) {
  if (!state.categoryId && categories[0]) return { ...state, categoryId: categories[0].id };
  return state;
}

function restoreProductForm(base, categories, draft) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return base;
  const next = { ...base };
  for (const key of ['name', 'slug', 'categoryId', 'description', 'priceFrom', 'width', 'height', 'depth']) {
    if (typeof draft[key] === 'string') next[key] = draft[key];
  }
  if (!categories.some((category) => category.id === next.categoryId)) {
    next.categoryId = base.categoryId;
  }
  if (typeof draft.visible === 'boolean') next.visible = draft.visible;
  if (Array.isArray(draft.materialCodes)
      && draft.materialCodes.every((code) => typeof code === 'string' && Object.hasOwn(materials, code))) {
    next.materialCodes = [...new Set(draft.materialCodes)];
  }
  if (Array.isArray(draft.specifications)
      && draft.specifications.every((spec) => spec && typeof spec.name === 'string' && typeof spec.value === 'string')
      && draft.specifications.length <= adminLimits.specsMax) {
    next.specifications = draft.specifications.map(({ name, value }) => ({ name, value }));
  }
  return next;
}

function sameProductForm(left, right) {
  return left.name === right.name
    && left.slug === right.slug
    && left.categoryId === right.categoryId
    && left.description === right.description
    && left.priceFrom === right.priceFrom
    && left.width === right.width
    && left.height === right.height
    && left.depth === right.depth
    && left.visible === right.visible
    && JSON.stringify(left.materialCodes) === JSON.stringify(right.materialCodes)
    && JSON.stringify(left.specifications) === JSON.stringify(right.specifications);
}

function describedBy(...ids) {
  const value = ids.filter(Boolean).join(' ');
  return value || undefined;
}

function FieldError({ id, message }) {
  return message ? <small className="tool-error" id={id}>{message}</small> : null;
}

function ProductForm({ categories, product, readOnly, notice }) {
  const isNew = !product;
  const navigate = useNavigate();
  const generation = useDemoGeneration();
  const draftKey = `product:${product?.id ?? 'new'}`;
  const [form, setForm] = useState(() => restoreProductForm(
    withDefaultCategory(toFormState(product), categories),
    categories,
    readAdminDraft(draftKey, generation),
  ));
  const [saved, setSaved] = useState(() => {
    if (!product) return null;
    const { images: _images, ...meta } = product;
    return meta;
  });
  const [images, setImages] = useState(() => product?.images ?? []);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [statusMessage, setStatusMessage] = useState(notice ?? '');
  const [pending, setPending] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [focusErrorsToken, setFocusErrorsToken] = useState(0);
  const advancedRef = useRef(null);
  const formRef = useRef(null);
  const savePanelRef = useRef(null);
  const mountedRef = useRef(false);
  const disabled = readOnly || pending;
  const busy = pending || deletePending;
  const baselineForm = withDefaultCategory(toFormState(saved), categories);
  const formDirty = !sameProductForm(form, baselineForm);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!focusErrorsToken) return;
    const target = formRef.current?.querySelector(
      'input[aria-invalid="true"], select[aria-invalid="true"], textarea[aria-invalid="true"]',
    );
    target?.focus();
  }, [focusErrorsToken]);

  useEffect(() => {
    if (formDirty) writeAdminDraft(draftKey, form, generation);
    else clearAdminDraft(draftKey);
  }, [draftKey, formDirty, form, generation]);

  useUnsavedChanges({
    dirty: formDirty,
    message: 'В форме товара есть несохранённые изменения. Уйти без сохранения?',
    onDiscard: () => clearAdminDraft(draftKey),
  });

  function revealFocusedControl(event) {
    const control = event.target;
    const panel = savePanelRef.current;
    if (!panel || panel.contains(control)) return;

    // Measure after the browser has scrolled the focused control into the viewport.
    requestAnimationFrame(() => {
      if (document.activeElement !== control || !panel.isConnected) return;
      const bounds = control.getBoundingClientRect();
      const panelBounds = panel.getBoundingClientRect();
      if (bounds.bottom <= panelBounds.top || bounds.top >= panelBounds.bottom) return;

      window.scrollBy({ top: bounds.bottom - panelBounds.top + 8, behavior: 'instant' });
    });
  }

  function clearError(...keys) {
    setFieldErrors((current) => {
      if (!keys.some((key) => Object.hasOwn(current, key))) return current;
      const next = { ...current };
      keys.forEach((key) => { delete next[key]; });
      return next;
    });
  }

  function clearSpecificationErrors() {
    setFieldErrors((current) => {
      const next = {};
      let changed = false;
      for (const [key, value] of Object.entries(current)) {
        if (key.startsWith('specifications')) changed = true;
        else next[key] = value;
      }
      return changed ? next : current;
    });
  }

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    clearError(field);
    setFormError('');
  }

  function toggleMaterial(code, checked) {
    const selected = new Set(form.materialCodes);
    if (checked) selected.add(code);
    else selected.delete(code);
    setForm((current) => ({
      ...current,
      materialCodes: Object.keys(materials).filter((material) => selected.has(material)),
    }));
    clearError('materialCodes');
    setFormError('');
  }

  function updateSpecification(index, field, value) {
    setForm((current) => ({
      ...current,
      specifications: current.specifications.map((spec, specIndex) =>
        (specIndex === index ? { ...spec, [field]: value } : spec)),
    }));
    clearError(`specifications.${index}.${field}`, `specifications.${index}`, 'specifications');
    setFormError('');
  }

  function addSpecification() {
    if (form.specifications.length >= adminLimits.specsMax) return;
    setForm((current) => ({
      ...current,
      specifications: [...current.specifications, { name: '', value: '' }],
    }));
    clearError('specifications');
    setFormError('');
  }

  function removeSpecification(index) {
    setForm((current) => ({
      ...current,
      specifications: current.specifications.filter((_, specIndex) => specIndex !== index),
    }));
    clearSpecificationErrors();
    setFormError('');
  }

  function moveSpecification(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= form.specifications.length) return;
    setForm((current) => {
      const next = [...current.specifications];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...current, specifications: next };
    });
    clearSpecificationErrors();
    setFormError('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (pending || readOnly) return;
    const payload = {
      name: form.name,
      slug: form.slug,
      categoryId: form.categoryId,
      description: form.description,
      priceFrom: numberOrRaw(form.priceFrom),
      dimensions: {
        width: numberOrRaw(form.width),
        height: numberOrRaw(form.height),
        depth: numberOrRaw(form.depth),
      },
      materialCodes: form.materialCodes,
      specifications: form.specifications.map(({ name, value }) => ({ name, value })),
      visible: form.visible,
    };
    const { errors, values } = validateProductFields(payload, { partial: !isNew });
    setFieldErrors(errors);
    setFormError('');
    setStatusMessage('');
    if (Object.keys(errors).length > 0) {
      if (errors.slug && advancedRef.current) advancedRef.current.open = true;
      setFormError('Проверьте заполнение полей.');
      setFocusErrorsToken((value) => value + 1);
      return;
    }
    setPending(true);
    try {
      const savedProduct = isNew
        ? await admin.createProduct(values, { generation })
        : await admin.updateProduct(product.id, values, { generation });
      if (!mountedRef.current) return;
      if (isNew) {
        clearAdminDraft(draftKey);
        navigate(`/admin/products/${encodeURIComponent(savedProduct.id)}`, {
          replace: true,
          state: { notice: 'Товар создан и сохранён.' },
        });
      } else {
        const { images: _updatedImages, ...updatedMeta } = savedProduct;
        setSaved((current) => ({ ...(current ?? {}), ...updatedMeta }));
        setForm(toFormState(updatedMeta));
        clearAdminDraft(draftKey);
        setStatusMessage('Изменения сохранены.');
      }
    } catch (error) {
      if (!mountedRef.current) return;
      const message = adminErrorMessage(error, 'Не удалось сохранить товар. Повторите попытку.');
      if (error?.code === 'already_exists') {
        setFieldErrors((current) => ({ ...current, slug: message }));
        if (advancedRef.current) advancedRef.current.open = true;
        setFocusErrorsToken((value) => value + 1);
      }
      setFormError(message);
    } finally {
      if (mountedRef.current) setPending(false);
    }
  }

  async function handleDelete() {
    if (busy || readOnly || isNew) return;
    const title = saved?.name ?? product.name;
    if (!window.confirm(`Удалить товар «${title}»? Это действие нельзя отменить.`)) return;
    setDeletePending(true);
    setFormError('');
    setStatusMessage('');
    try {
      await admin.deleteProduct(product.id, { generation });
      clearAdminDraft(draftKey);
      navigate('/admin/products', {
        replace: true,
        state: { notice: `Товар «${title}» удалён.` },
      });
    } catch (error) {
      setFormError(adminErrorMessage(error, 'Не удалось удалить товар. Повторите попытку.'));
      setDeletePending(false);
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <p className="eyebrow">Каталог</p>
          <h1 tabIndex={-1}>{isNew ? 'Новый товар' : 'Редактирование товара'}</h1>
          <p className="admin-lead">
            {isNew
              ? 'Заполните сведения о товаре. Новый товар создаётся скрытым до публикации.'
              : `Товар «${saved?.name ?? product.name}». Изменения появятся на сайте после сохранения.`}
          </p>
        </div>
        <div className="tool-actions">
          <Link className="tool-secondary admin-secondary-link" to="/admin/products">
            К списку товаров
          </Link>
        </div>
      </div>

      {readOnly && (
        <p className="admin-readonly-note" role="note">
          Демо-режим: товар доступен для просмотра. Редактирование появится на следующем этапе.
        </p>
      )}

      {statusMessage && <p className="admin-success" role="status">{statusMessage}</p>}
      {formError && <p className="tool-error admin-form-error" role="alert">{formError}</p>}

      <form ref={formRef} className="admin-product-form" noValidate aria-busy={pending}
        onFocus={revealFocusedControl} onSubmit={handleSubmit}>
        <section className="admin-panel admin-form-section" aria-labelledby="product-main-title">
          <h2 id="product-main-title">Основное</h2>
          <div className="admin-form-grid">
            <div className="admin-field">
              <label className="tool-field">
                Название товара
                <input name="product-name" value={form.name} disabled={disabled}
                  aria-invalid={fieldErrors.name ? 'true' : undefined}
                  aria-describedby={fieldErrors.name ? 'product-name-error' : undefined}
                  onChange={(event) => updateField('name', event.target.value)} />
              </label>
              <FieldError id="product-name-error" message={fieldErrors.name} />
            </div>
            <div className="admin-field">
              <label className="tool-field">
                Категория
                <select name="product-category" value={form.categoryId} disabled={disabled}
                  aria-invalid={fieldErrors.categoryId ? 'true' : undefined}
                  aria-describedby={fieldErrors.categoryId ? 'product-category-error' : undefined}
                  onChange={(event) => updateField('categoryId', event.target.value)}>
                  {categories.length === 0 && <option value="">Нет категорий</option>}
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>
              <FieldError id="product-category-error" message={fieldErrors.categoryId} />
            </div>
            <div className="admin-field admin-field-wide">
              <label className="tool-field">
                Описание
                <textarea name="product-description" rows={4} value={form.description} disabled={disabled}
                  aria-invalid={fieldErrors.description ? 'true' : undefined}
                  aria-describedby={fieldErrors.description ? 'product-description-error' : undefined}
                  onChange={(event) => updateField('description', event.target.value)} />
              </label>
              <FieldError id="product-description-error" message={fieldErrors.description} />
            </div>
          </div>
          <details ref={advancedRef} className="admin-advanced">
            <summary>Дополнительные настройки</summary>
            <div className="admin-advanced-body">
              <div className="admin-field">
                <label className="tool-field">
                  Адрес страницы
                  <input name="product-slug" value={form.slug} disabled={disabled}
                    placeholder={isNew ? 'Создастся автоматически' : undefined}
                    aria-invalid={fieldErrors.slug ? 'true' : undefined}
                    aria-describedby={fieldErrors.slug ? 'product-slug-error' : undefined}
                    onChange={(event) => updateField('slug', event.target.value)} />
                </label>
                <small className="admin-hint">
                  {isNew
                    ? 'Необязательно. Если оставить пустым, адрес создастся из названия.'
                    : 'Строчные латинские буквы, цифры и дефис. Старые ссылки перестанут открываться.'}
                </small>
                <FieldError id="product-slug-error" message={fieldErrors.slug} />
              </div>
            </div>
          </details>
        </section>

        <section className="admin-panel admin-form-section" aria-labelledby="product-price-title">
          <h2 id="product-price-title">Цена и размеры</h2>
          <div className="admin-form-grid admin-form-grid-prices">
            <div className="admin-field">
              <label className="tool-field">
                Цена от, ₽
                <input name="product-price" type="number" inputMode="numeric" min="0" step="1"
                  max={adminLimits.priceMax} value={form.priceFrom} disabled={disabled}
                  aria-invalid={fieldErrors.priceFrom ? 'true' : undefined}
                  aria-describedby={fieldErrors.priceFrom ? 'product-price-error' : undefined}
                  onChange={(event) => updateField('priceFrom', event.target.value)} />
              </label>
              <small className="admin-hint">Целое число от 0 до 100 000 000 ₽.</small>
              <FieldError id="product-price-error" message={fieldErrors.priceFrom} />
            </div>
            <div className="admin-field">
              <label className="tool-field">
                Ширина, мм
                <input name="product-width" type="number" inputMode="numeric" min={adminLimits.dimensionMin}
                  max={adminLimits.dimensionMax} step="1" value={form.width} disabled={disabled}
                  aria-invalid={fieldErrors.width || fieldErrors.dimensions ? 'true' : undefined}
                  aria-describedby={describedBy(
                    fieldErrors.width && 'product-width-error',
                    fieldErrors.dimensions && 'product-dimensions-error',
                  )}
                  onChange={(event) => {
                    updateField('width', event.target.value);
                    clearError('dimensions');
                  }} />
              </label>
              <FieldError id="product-width-error" message={fieldErrors.width} />
            </div>
            <div className="admin-field">
              <label className="tool-field">
                Высота, мм
                <input name="product-height" type="number" inputMode="numeric" min={adminLimits.dimensionMin}
                  max={adminLimits.dimensionMax} step="1" value={form.height} disabled={disabled}
                  aria-invalid={fieldErrors.height || fieldErrors.dimensions ? 'true' : undefined}
                  aria-describedby={describedBy(
                    fieldErrors.height && 'product-height-error',
                    fieldErrors.dimensions && 'product-dimensions-error',
                  )}
                  onChange={(event) => {
                    updateField('height', event.target.value);
                    clearError('dimensions');
                  }} />
              </label>
              <FieldError id="product-height-error" message={fieldErrors.height} />
            </div>
            <div className="admin-field">
              <label className="tool-field">
                Глубина, мм
                <input name="product-depth" type="number" inputMode="numeric" min={adminLimits.dimensionMin}
                  max={adminLimits.dimensionMax} step="1" value={form.depth} disabled={disabled}
                  aria-invalid={fieldErrors.depth || fieldErrors.dimensions ? 'true' : undefined}
                  aria-describedby={describedBy(
                    fieldErrors.depth && 'product-depth-error',
                    fieldErrors.dimensions && 'product-dimensions-error',
                  )}
                  onChange={(event) => {
                    updateField('depth', event.target.value);
                    clearError('dimensions');
                  }} />
              </label>
              <FieldError id="product-depth-error" message={fieldErrors.depth} />
            </div>
          </div>
          <small className="admin-hint">Размеры указываются в миллиметрах: от 100 до 20 000 мм.</small>
          <FieldError id="product-dimensions-error" message={fieldErrors.dimensions} />
        </section>

        <section className="admin-panel admin-form-section" aria-labelledby="product-materials-title">
          <h2 id="product-materials-title">Материалы</h2>
          <fieldset className="admin-fieldset"
            aria-invalid={fieldErrors.materialCodes ? 'true' : undefined}
            aria-describedby={fieldErrors.materialCodes ? 'product-materials-error' : undefined}>
            <legend>Выберите материалы, доступные для изделия</legend>
            <div className="admin-checkbox-row">
              {Object.entries(materials).map(([code, label]) => (
                <label key={code} className="admin-checkbox">
                  <input type="checkbox" checked={form.materialCodes.includes(code)} disabled={disabled}
                    onChange={(event) => toggleMaterial(code, event.target.checked)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <FieldError id="product-materials-error" message={fieldErrors.materialCodes} />
        </section>

        <section className="admin-panel admin-form-section" aria-labelledby="product-specs-title">
          <div className="admin-section-head">
            <h2 id="product-specs-title">Характеристики</h2>
            {!readOnly && (
              <button type="button" className="tool-secondary admin-small"
                disabled={disabled || form.specifications.length >= adminLimits.specsMax}
                onClick={addSpecification}>
                Добавить характеристику
              </button>
            )}
          </div>
          <p className="admin-hint">
            Например, «Фасад — ЛДСП Egger» или «Фурнитура — Blum». Порядок строк сохраняется на странице товара.
          </p>
          <FieldError id="product-specs-error" message={fieldErrors.specifications} />
          {form.specifications.length === 0 ? (
            <p className="admin-hint">Характеристик пока нет.</p>
          ) : (
            <ol className="admin-spec-list">
              {form.specifications.map((spec, index) => (
                <li key={index} className="admin-spec-row">
                  <div className="admin-field">
                    <label className="tool-field">
                      Название характеристики
                      <input value={spec.name} disabled={disabled}
                        aria-label={`Название характеристики ${index + 1}`}
                        aria-invalid={fieldErrors[`specifications.${index}.name`] ? 'true' : undefined}
                        aria-describedby={fieldErrors[`specifications.${index}.name`]
                          ? `product-spec-${index}-name-error`
                          : undefined}
                        placeholder="Например, Фасад"
                        onChange={(event) => updateSpecification(index, 'name', event.target.value)} />
                    </label>
                    <FieldError id={`product-spec-${index}-name-error`}
                      message={fieldErrors[`specifications.${index}.name`]} />
                  </div>
                  <div className="admin-field">
                    <label className="tool-field">
                      Значение характеристики
                      <input value={spec.value} disabled={disabled}
                        aria-label={`Значение характеристики ${index + 1}`}
                        aria-invalid={fieldErrors[`specifications.${index}.value`] ? 'true' : undefined}
                        aria-describedby={fieldErrors[`specifications.${index}.value`]
                          ? `product-spec-${index}-value-error`
                          : undefined}
                        placeholder="Например, ЛДСП Egger"
                        onChange={(event) => updateSpecification(index, 'value', event.target.value)} />
                    </label>
                    <FieldError id={`product-spec-${index}-value-error`}
                      message={fieldErrors[`specifications.${index}.value`]} />
                  </div>
                  {!readOnly && (
                    <div className="admin-spec-actions">
                      <button type="button" className="tool-secondary admin-small"
                        disabled={disabled || index === 0}
                        aria-label={`Переместить характеристику ${index + 1} выше`}
                        onClick={() => moveSpecification(index, -1)}>
                        Выше
                      </button>
                      <button type="button" className="tool-secondary admin-small"
                        disabled={disabled || index === form.specifications.length - 1}
                        aria-label={`Переместить характеристику ${index + 1} ниже`}
                        onClick={() => moveSpecification(index, 1)}>
                        Ниже
                      </button>
                      <button type="button" className="tool-secondary admin-small admin-danger"
                        disabled={disabled}
                        aria-label={`Удалить характеристику ${index + 1}`}
                        onClick={() => removeSpecification(index)}>
                        Удалить
                      </button>
                    </div>
                  )}
                  <FieldError id={`product-spec-${index}-error`}
                    message={fieldErrors[`specifications.${index}`]} />
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="admin-panel admin-form-section" aria-labelledby="product-visibility-title">
          <h2 id="product-visibility-title">Публикация</h2>
          <label className="admin-checkbox">
            <input type="checkbox" checked={form.visible} disabled={disabled}
              aria-invalid={fieldErrors.visible ? 'true' : undefined}
              aria-describedby={fieldErrors.visible ? 'product-visible-error' : undefined}
              onChange={(event) => {
                setForm((current) => ({ ...current, visible: event.target.checked }));
                setFormError('');
              }} />
            <span>Показывать товар на сайте</span>
          </label>
          <p className="admin-hint">
            Скрытый товар не виден покупателям, но остаётся в админке. Его фотографии доступны только здесь.
          </p>
          <FieldError id="product-visible-error" message={fieldErrors.visible} />
        </section>

        {saved && (
          <AdminProductImages
            productId={saved.id}
            images={images}
            readOnly={readOnly}
            onImagesChange={setImages}
          />
        )}
        {!saved && (
          <section className="admin-panel admin-form-section admin-photos" aria-labelledby="product-photos-title">
            <h2 id="product-photos-title">Фотографии</h2>
            <p className="admin-hint">Сохраните товар, чтобы добавить фотографии.</p>
          </section>
        )}

        {!readOnly && (
          <div ref={savePanelRef} className="admin-save-panel" role="region" aria-label="Сохранение товара">
            <div className="tool-actions">
              <button type="submit" className="button admin-submit" disabled={busy}>
                {pending
                  ? (isNew ? 'Создаём…' : 'Сохраняем…')
                  : (isNew ? 'Создать товар' : 'Сохранить товар')}
              </button>
              <Link className="tool-secondary admin-secondary-link" to="/admin/products">Отмена</Link>
            </div>
            {!isNew && (
              <button type="button" className="tool-secondary admin-secondary-link admin-danger admin-delete-right"
                disabled={busy} onClick={handleDelete}>
                {deletePending ? 'Удаляем…' : 'Удалить товар'}
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

export default function AdminProductEditPage() {
  const { id } = useParams();
  const location = useLocation();
  const isNew = !id;
  const resource = useResource(loadEditorData, id ?? 'new');

  if (admin.readOnly && isNew) {
    return (
      <div className="admin-page">
        <div className="admin-page-head">
          <div>
            <p className="eyebrow">Каталог</p>
            <h1 tabIndex={-1}>Новый товар</h1>
            <p className="admin-lead">Добавление товаров в демо-режиме пока недоступно.</p>
          </div>
          <div className="tool-actions">
            <Link className="tool-secondary admin-secondary-link" to="/admin/products">
              К списку товаров
            </Link>
          </div>
        </div>
        <p className="admin-readonly-note" role="note">
          Демо-режим: каталог доступен для просмотра. Редактирование появится на следующем этапе.
        </p>
      </div>
    );
  }

  if (!resource.data) {
    return (
      <div className="admin-page">
        <div className="admin-page-head">
          <div>
            <p className="eyebrow">Каталог</p>
            <h1 tabIndex={-1}>{isNew ? 'Новый товар' : 'Редактирование товара'}</h1>
          </div>
        </div>
        <DataStatus resource={resource} />
      </div>
    );
  }

  const { product, categories } = resource.data;
  const notice = typeof location.state?.notice === 'string' ? location.state.notice : '';

  return (
    <ProductForm
      key={product?.id ?? 'new'}
      categories={categories}
      product={product}
      readOnly={admin.readOnly}
      notice={notice}
    />
  );
}
