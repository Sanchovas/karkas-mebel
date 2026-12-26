import { useEffect, useRef, useState } from 'react';
import { admin } from '#admin-adapter';
import { clearAdminDraft, readAdminDraft, writeAdminDraft } from '../data/admin-drafts';
import { adminErrorMessage } from '../data/admin-contract';
import { useResource } from '../data/use-resource';
import { useUnsavedChanges } from '../data/unsaved-changes';
import { validateCategoryFields } from '../domain/admin-catalog';
import DataStatus from '../ui/DataStatus';
import { useDemoGeneration } from '../ui/DemoWriteScope';
import Icon from '../ui/Icon';
import useAdminReorder from '../ui/useAdminReorder';

const loadCategories = () => admin.listCategories();
const createDraftKey = 'categories:new';
const editDraftKey = 'categories:edit';

function categoryError(error, fallback) {
  return adminErrorMessage(error, fallback);
}

function readCreateDraft(generation) {
  const draft = readAdminDraft(createDraftKey, generation);
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return null;
  return {
    name: typeof draft.name === 'string' ? draft.name : '',
    slug: typeof draft.slug === 'string' ? draft.slug : '',
  };
}

function readEditDraft(generation) {
  const draft = readAdminDraft(editDraftKey, generation);
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return null;
  if (typeof draft.id !== 'string' || typeof draft.name !== 'string' || typeof draft.slug !== 'string') return null;
  return { id: draft.id, name: draft.name, slug: draft.slug };
}

export default function AdminCategoriesPage() {
  const generation = useDemoGeneration();
  const resource = useResource(loadCategories, 'categories');
  const [items, setItems] = useState(null);
  const list = items ?? resource.data ?? null;

  const [initialCreateDraft] = useState(() => readCreateDraft(generation));
  const [name, setName] = useState(() => initialCreateDraft?.name ?? '');
  const [slug, setSlug] = useState(() => initialCreateDraft?.slug ?? '');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');

  const [initialEditDraft] = useState(() => readEditDraft(generation));
  const [editingId, setEditingId] = useState(() => initialEditDraft?.id ?? null);
  const [editName, setEditName] = useState(() => initialEditDraft?.name ?? '');
  const [editSlug, setEditSlug] = useState(() => initialEditDraft?.slug ?? '');
  const [editErrors, setEditErrors] = useState({});
  const [editFormError, setEditFormError] = useState('');

  const [focusCreateErrorsToken, setFocusCreateErrorsToken] = useState(0);
  const [focusEditErrorsToken, setFocusEditErrorsToken] = useState(0);
  const [pendingAction, setPendingAction] = useState(null);
  const busyRef = useRef(false);
  const createFormRef = useRef(null);
  const createAdvancedRef = useRef(null);
  const editFormRef = useRef(null);
  const editAdvancedRef = useRef(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [orderMessage, setOrderMessage] = useState('');
  const [actionError, setActionError] = useState('');

  const busy = pendingAction !== null;
  const createPending = pendingAction?.type === 'create';
  const editPending = pendingAction?.type === 'edit';
  const reorder = useAdminReorder((from, to) => moveCategory(
    list.findIndex((item) => item.id === from),
    list.findIndex((item) => item.id === to),
  ), busy);
  const editingItem = editingId && list ? list.find((item) => item.id === editingId) ?? null : null;
  const editDirty = Boolean(editingItem)
    && (editName !== editingItem.name || editSlug !== editingItem.slug);
  const createDirty = name !== '' || slug !== '';

  useEffect(() => {
    if (!focusCreateErrorsToken || busy) return;
    createFormRef.current?.querySelector(
      'input[aria-invalid="true"], select[aria-invalid="true"], textarea[aria-invalid="true"]',
    )?.focus();
  }, [busy, focusCreateErrorsToken]);

  useEffect(() => {
    if (!focusEditErrorsToken || busy) return;
    editFormRef.current?.querySelector(
      'input[aria-invalid="true"], select[aria-invalid="true"], textarea[aria-invalid="true"]',
    )?.focus();
  }, [busy, focusEditErrorsToken]);

  useEffect(() => {
    if (createDirty) writeAdminDraft(createDraftKey, { name, slug }, generation);
    else clearAdminDraft(createDraftKey);
  }, [createDirty, name, slug, generation]);

  useEffect(() => {
    if (!list) return;
    if (editDirty) writeAdminDraft(editDraftKey, { id: editingId, name: editName, slug: editSlug }, generation);
    else clearAdminDraft(editDraftKey);
  }, [list, editDirty, editingId, editName, editSlug, generation]);

  useEffect(() => {
    if (!list || !editingId || editingItem) return;
    clearAdminDraft(editDraftKey);
    setEditingId(null);
    setEditName('');
    setEditSlug('');
    setEditErrors({});
    setEditFormError('');
  }, [list, editingId, editingItem]);

  useUnsavedChanges({
    dirty: createDirty || editDirty,
    message: 'В формах категорий есть несохранённые изменения. Уйти без сохранения?',
    onDiscard: () => {
      clearAdminDraft(createDraftKey);
      clearAdminDraft(editDraftKey);
    },
  });

  function beginAction(action) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setPendingAction(action);
    return true;
  }

  function endAction() {
    busyRef.current = false;
    setPendingAction(null);
  }

  async function rereadAfterConflict(error) {
    if (!error || error.code === 'demo_generation_conflict' || (error.status !== 409 && error.status !== 404)) return;
    try {
      setItems(await admin.listCategories());
    } catch {
      // Исходная ошибка действия важнее результата повторного чтения.
    }
  }

  async function createCategory(event) {
    event.preventDefault();
    if (busyRef.current || !list) return;
    const { errors, values } = validateCategoryFields({ name, slug }, { partial: false });
    setFieldErrors(errors);
    setFormError('');
    if (Object.keys(errors).length > 0) {
      if (errors.slug && createAdvancedRef.current) createAdvancedRef.current.open = true;
      setFocusCreateErrorsToken((value) => value + 1);
      return;
    }
    if (!beginAction({ type: 'create' })) return;
    setStatusMessage('');
    setActionError('');
    try {
      const created = await admin.createCategory({
        name: values.name,
        ...(values.slug ? { slug: values.slug } : {}),
      }, { generation });
      setItems((current) => {
        const base = current ?? resource.data ?? [];
        return base.some((item) => item.id === created.id) ? base : [...base, created];
      });
      clearAdminDraft(createDraftKey);
      setName('');
      setSlug('');
      setStatusMessage('Категория добавлена.');
    } catch (error) {
      const message = categoryError(error, 'Не удалось добавить категорию. Повторите попытку.');
      if (error?.code === 'already_exists') {
        setFieldErrors({ slug: message });
        if (createAdvancedRef.current) createAdvancedRef.current.open = true;
        setFocusCreateErrorsToken((value) => value + 1);
      } else {
        setFormError(message);
      }
      await rereadAfterConflict(error);
    } finally {
      endAction();
    }
  }

  function startEdit(item) {
    if (busyRef.current || editingId === item.id) return;
    if (editDirty && editingId !== null &&
        !window.confirm('В форме категории есть несохранённые изменения. Перейти к другой категории?')) {
      return;
    }
    clearAdminDraft(editDraftKey);
    if (editAdvancedRef.current) editAdvancedRef.current.open = false;
    setEditingId(item.id);
    setEditName(item.name);
    setEditSlug(item.slug);
    setEditErrors({});
    setEditFormError('');
    setStatusMessage('');
    setActionError('');
  }

  function cancelEdit() {
    if (busyRef.current) return;
    if (editDirty && !window.confirm('Отменить изменения категории?')) return;
    clearAdminDraft(editDraftKey);
    setEditingId(null);
    setEditName('');
    setEditSlug('');
    setEditErrors({});
    setEditFormError('');
  }

  async function saveEdit(event, id) {
    event.preventDefault();
    if (busyRef.current) return;
    const { errors, values } = validateCategoryFields(
      { name: editName, slug: editSlug },
      { partial: true },
    );
    setEditErrors(errors);
    setEditFormError('');
    if (Object.keys(errors).length > 0) {
      if (errors.slug && editAdvancedRef.current) editAdvancedRef.current.open = true;
      setFocusEditErrorsToken((value) => value + 1);
      return;
    }
    if (!beginAction({ type: 'edit', id })) return;
    setStatusMessage('');
    try {
      const updated = await admin.updateCategory(id, { name: values.name, slug: values.slug }, { generation });
      setItems((current) => {
        const base = current ?? resource.data ?? [];
        return base.map((item) => (item.id === updated.id ? updated : item));
      });
      clearAdminDraft(editDraftKey);
      setEditingId(null);
      setEditName('');
      setEditSlug('');
      setStatusMessage('Категория сохранена.');
    } catch (error) {
      const message = categoryError(error, 'Не удалось сохранить категорию. Повторите попытку.');
      if (error?.code === 'already_exists') {
        setEditErrors({ slug: message });
        if (editAdvancedRef.current) editAdvancedRef.current.open = true;
        setFocusEditErrorsToken((value) => value + 1);
      } else {
        setEditFormError(message);
      }
      await rereadAfterConflict(error);
    } finally {
      endAction();
    }
  }

  async function moveCategory(index, target, button) {
    if (!list || index < 0 || target < 0 || target >= list.length || index === target || busyRef.current) return;
    const ids = list.map((item) => item.id);
    const [id] = ids.splice(index, 1);
    ids.splice(target, 0, id);
    if (!beginAction({ type: 'reorder' })) return;
    reorder.rememberFocus(button);
    setActionError('');
    setStatusMessage('');
    setOrderMessage('');
    try {
      const ordered = await admin.reorderCategories(ids, { generation });
      setItems(ordered);
      setOrderMessage('Порядок категорий сохранён.');
    } catch (error) {
      setActionError(categoryError(error, 'Не удалось изменить порядок категорий. Повторите попытку.'));
      await rereadAfterConflict(error);
    } finally {
      endAction();
    }
  }

  async function deleteCategory(item) {
    if (busyRef.current) return;
    if (!window.confirm(`Удалить категорию «${item.name}»? Это действие нельзя отменить.`)) return;
    if (!beginAction({ type: 'delete', id: item.id })) return;
    setActionError('');
    setStatusMessage('');
    try {
      await admin.deleteCategory(item.id, { generation });
      setItems((current) => (current ?? resource.data ?? []).filter((entry) => entry.id !== item.id));
      setStatusMessage('Категория удалена.');
    } catch (error) {
      setActionError(categoryError(error, 'Не удалось удалить категорию. Повторите попытку.'));
      await rereadAfterConflict(error);
    } finally {
      endAction();
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-head">
        <div>
          <p className="eyebrow">Каталог</p>
          <h1 tabIndex={-1}>Категории</h1>
          <p className="admin-lead">
            Меняйте порядок категорий в каталоге перетаскиванием за ручку или стрелками.
          </p>
        </div>
      </div>

      {admin.readOnly && (
        <p className="admin-readonly-note" role="note">
          Демо-режим: категории доступны для просмотра. Редактирование появится на следующем этапе.
        </p>
      )}

      {!admin.readOnly && (
        <form ref={createFormRef} className="admin-panel admin-create-panel" noValidate
          aria-busy={createPending || !list} onSubmit={createCategory}>
          <h2>Новая категория</h2>
          <div className="admin-form-grid">
            <div className="admin-field admin-field-wide">
              <label className="tool-field">
                Название категории
                <input name="category-name" value={name} disabled={busy || !list}
                  aria-invalid={fieldErrors.name ? 'true' : undefined}
                  aria-describedby={fieldErrors.name ? 'category-name-error' : undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                    setFieldErrors((current) => ({ ...current, name: undefined }));
                    setFormError('');
                  }} />
              </label>
              {fieldErrors.name && (
                <small className="tool-error" id="category-name-error">{fieldErrors.name}</small>
              )}
            </div>
          </div>
          <details ref={createAdvancedRef} className="admin-advanced"
            open={initialCreateDraft?.slug ? true : undefined}>
            <summary>Дополнительные настройки</summary>
            <div className="admin-advanced-body">
              <div className="admin-field">
                <label className="tool-field">
                  Адрес страницы
                  <input name="category-slug" value={slug} disabled={busy || !list}
                    placeholder="Создастся автоматически"
                    aria-invalid={fieldErrors.slug ? 'true' : undefined}
                    aria-describedby={fieldErrors.slug ? 'category-slug-error' : undefined}
                    onChange={(event) => {
                      setSlug(event.target.value);
                      setFieldErrors((current) => ({ ...current, slug: undefined }));
                      setFormError('');
                    }} />
                </label>
                <small className="admin-hint">Необязательно. Строчные латинские буквы, цифры и дефис.</small>
                {fieldErrors.slug && (
                  <small className="tool-error" id="category-slug-error">{fieldErrors.slug}</small>
                )}
              </div>
            </div>
          </details>
          {formError && <p className="tool-error admin-form-error" role="alert">{formError}</p>}
          <div className="tool-actions">
            <button type="submit" className="button admin-submit" disabled={busy || !list}>
              {createPending ? 'Сохраняем…' : 'Добавить категорию'}
            </button>
          </div>
        </form>
      )}

      {statusMessage && <p className="admin-success" role="status">{statusMessage}</p>}
      <p className="visually-hidden" role="status">{orderMessage}</p>
      {actionError && <p className="tool-error admin-form-error" role="alert">{actionError}</p>}

      {!list ? (
        <DataStatus resource={resource} />
      ) : list.length === 0 ? (
        <p className="listing-empty">Категорий пока нет.</p>
      ) : (
        <ul className="admin-category-list">
          {list.map((item, index) => (
            <li key={item.id} className="admin-category-item" {...reorder.item(item.id)}>
              {editingId === item.id ? (
                <form ref={editFormRef} className="admin-category-edit" noValidate aria-busy={editPending}
                  onSubmit={(event) => saveEdit(event, item.id)}>
                  <div className="admin-form-grid">
                    <div className="admin-field admin-field-wide">
                      <label className="tool-field">
                        Название категории
                        <input value={editName} disabled={busy}
                          aria-invalid={editErrors.name ? 'true' : undefined}
                          aria-describedby={editErrors.name ? 'category-edit-name-error' : undefined}
                          onChange={(event) => {
                            setEditName(event.target.value);
                            setEditErrors((current) => ({ ...current, name: undefined }));
                          }} />
                      </label>
                      {editErrors.name && (
                        <small className="tool-error" id="category-edit-name-error">{editErrors.name}</small>
                      )}
                    </div>
                  </div>
                  <details ref={editAdvancedRef} className="admin-advanced"
                    open={initialEditDraft && editingId === initialEditDraft.id && initialEditDraft.slug
                      ? true
                      : undefined}>
                    <summary>Дополнительные настройки</summary>
                    <div className="admin-advanced-body">
                      <div className="admin-field">
                        <label className="tool-field">
                          Адрес страницы
                          <input value={editSlug} disabled={busy}
                            aria-invalid={editErrors.slug ? 'true' : undefined}
                            aria-describedby={editErrors.slug ? 'category-edit-slug-error' : undefined}
                            onChange={(event) => {
                              setEditSlug(event.target.value);
                              setEditErrors((current) => ({ ...current, slug: undefined }));
                            }} />
                        </label>
                        <small className="admin-hint">Строчные латинские буквы, цифры и дефис.</small>
                        {editErrors.slug && (
                          <small className="tool-error" id="category-edit-slug-error">{editErrors.slug}</small>
                        )}
                      </div>
                    </div>
                  </details>
                  {editFormError && <p className="tool-error admin-form-error" role="alert">{editFormError}</p>}
                  <div className="tool-actions admin-row-actions">
                    <button type="submit" className="button admin-small" disabled={busy}>
                      {editPending ? 'Сохраняем…' : 'Сохранить'}
                    </button>
                    <button type="button" className="tool-secondary admin-small" disabled={busy}
                      onClick={cancelEdit}>
                      Отмена
                    </button>
                  </div>
                </form>
              ) : (
                <div className="admin-category-row">
                  <div className="admin-category-info">
                    <h2>{item.name}</h2>
                    <p className="admin-meta">
                      Адрес: /catalog/{item.slug} · Товаров: {item.productCount}
                    </p>
                  </div>
                  {!admin.readOnly && (
                    <div className="admin-category-actions">
                      <span className="admin-drag-handle admin-icon-button" aria-hidden="true"
                        data-disabled={busy || list.length < 2}
                        title="Перетащить категорию" {...reorder.handle(item.id, busy || list.length < 2)}>
                        <Icon name="grip" />
                      </span>
                      <button type="button" className="tool-secondary admin-icon-button" data-order-control
                        disabled={index === 0} aria-disabled={busy || undefined}
                        aria-label={`Переместить категорию «${item.name}» выше`}
                        title="Переместить выше"
                        onClick={(event) => moveCategory(index, index - 1, event.currentTarget)}>
                        <Icon name="up" />
                      </button>
                      <button type="button" className="tool-secondary admin-icon-button" data-order-control
                        disabled={index === list.length - 1} aria-disabled={busy || undefined}
                        aria-label={`Переместить категорию «${item.name}» ниже`}
                        title="Переместить ниже"
                        onClick={(event) => moveCategory(index, index + 1, event.currentTarget)}>
                        <Icon name="down" />
                      </button>
                      <button type="button" className="tool-secondary admin-icon-button"
                        disabled={busy} aria-label="Переименовать" title="Переименовать"
                        onClick={() => startEdit(item)}>
                        <Icon name="edit" />
                      </button>
                      <button type="button" className="tool-secondary admin-icon-button admin-danger"
                        disabled={item.productCount > 0 || busy} aria-label="Удалить"
                        title={item.productCount > 0 ? 'В категории есть товары' : 'Удалить категорию'}
                        onClick={() => deleteCategory(item)}>
                        <Icon name="trash" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
