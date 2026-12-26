import { useEffect, useRef, useState } from 'react';
import { admin } from '#admin-adapter';
import { clearAdminDraft, readAdminDraft, writeAdminDraft } from '../data/admin-drafts';
import { adminErrorMessage } from '../data/admin-contract';
import { useUnsavedChanges } from '../data/unsaved-changes';
import { adminLimits, validateImageAltFields } from '../domain/admin-catalog';
import { prepareImageFile, validateImageSourceFile } from '../domain/admin-images';
import { useDemoGeneration } from './DemoWriteScope';
import Icon from './Icon';
import useAdminReorder from './useAdminReorder';

const acceptValue = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

function uploadSuccessMessage(count, total, errorCount) {
  if (errorCount === 0) {
    return count === 1 ? 'Фотография загружена.' : `Загружено фотографий: ${count}.`;
  }
  if (count > 0) return `Загружено ${count} из ${total} фотографий.`;
  return '';
}

export default function AdminProductImages({
  productId,
  images = [],
  onImagesChange,
  readOnly = false,
}) {
  const generation = useDemoGeneration();
  const [status, setStatus] = useState('');
  const [orderMessage, setOrderMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [uploadErrors, setUploadErrors] = useState([]);
  const altDraftKey = `product-images:${productId}`;
  const [altDrafts, setAltDrafts] = useState(() => {
    const stored = readAdminDraft(altDraftKey, generation);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    const restored = {};
    for (const [id, value] of Object.entries(stored)) {
      if (typeof value === 'string' && images.some((image) => image.id === id && image.alt !== value)) {
        restored[id] = value;
      }
    }
    return restored;
  });
  const [altErrors, setAltErrors] = useState({});
  const [pending, setPending] = useState('');
  const [pendingImageId, setPendingImageId] = useState(null);
  const [uploading, setUploading] = useState(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const previewUrlsRef = useRef(new Set());
  const reorder = useAdminReorder((from, to) => moveImage(
    images.findIndex((image) => image.id === from),
    images.findIndex((image) => image.id === to),
  ), pending !== '');

  const dirtyAltDrafts = {};
  for (const [id, value] of Object.entries(altDrafts)) {
    const image = images.find((item) => item.id === id);
    if (image && image.alt !== value) dirtyAltDrafts[id] = value;
  }
  const altDirty = Object.keys(dirtyAltDrafts).length > 0;
  const dirtyAltSignature = JSON.stringify(dirtyAltDrafts);

  useEffect(() => {
    if (altDirty) writeAdminDraft(altDraftKey, dirtyAltDrafts, generation);
    else clearAdminDraft(altDraftKey);
  }, [altDraftKey, altDirty, dirtyAltSignature, generation]);

  useUnsavedChanges({
    dirty: altDirty,
    message: 'Есть несохранённые описания фотографий. Уйти без сохранения?',
    onDiscard: () => clearAdminDraft(altDraftKey),
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
      previewUrlsRef.current.clear();
    };
  }, []);

  function createPreviewUrl(blob) {
    const url = URL.createObjectURL(blob);
    previewUrlsRef.current.add(url);
    return url;
  }

  function releasePreviewUrl(url) {
    if (url && previewUrlsRef.current.delete(url)) URL.revokeObjectURL(url);
  }

  function acquire(kind, imageId = null) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setPending(kind);
    setPendingImageId(imageId);
    return true;
  }

  function release() {
    busyRef.current = false;
    if (!mountedRef.current) return;
    setPending('');
    setPendingImageId(null);
  }

  function resetFeedback() {
    if (!mountedRef.current) return;
    setStatus('');
    setOrderMessage('');
    setActionError('');
    setUploadErrors([]);
  }

  async function handleFiles(event) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length === 0 || readOnly || !acquire('upload')) return;
    resetFeedback();

    const available = adminLimits.imagesMax - images.length;
    if (available <= 0) {
      setActionError(
        `Достигнут лимит: у товара может быть не более ${adminLimits.imagesMax} фотографий. Удалите одну, чтобы добавить новую.`,
      );
      release();
      return;
    }
    if (files.length > available) {
      setActionError(
        `У товара может быть не более ${adminLimits.imagesMax} фотографий. Сейчас можно добавить ещё ${available}.`,
      );
      release();
      return;
    }

    let current = images;
    let uploadedCount = 0;
    const errors = [];
    try {
      for (let index = 0; index < files.length; index += 1) {
        if (!mountedRef.current) break;
        const file = files[index];
        const name = file.name || `фото ${index + 1}`;
        setUploading({ name, index: index + 1, total: files.length, phase: 'prepare', previewUrl: '' });

        const invalid = validateImageSourceFile(file);
        if (invalid) {
          errors.push({ name, message: invalid });
          continue;
        }

        let prepared;
        try {
          prepared = await prepareImageFile(file);
        } catch (error) {
          errors.push({
            name,
            message: error instanceof Error && error.message
              ? error.message
              : 'Не удалось подготовить изображение.',
          });
          continue;
        }
        if (!mountedRef.current) break;

        const previewUrl = createPreviewUrl(prepared.blob);
        setUploading({
          name, index: index + 1, total: files.length, phase: 'upload', previewUrl,
        });
        try {
          const uploaded = await admin.uploadImage(productId, prepared.blob, { generation });
          if (!mountedRef.current) break;
          current = [...current, uploaded];
          uploadedCount += 1;
          onImagesChange(current);
        } catch (error) {
          errors.push({
            name,
            message: adminErrorMessage(error, 'Не удалось загрузить фотографию. Повторите попытку.'),
          });
          if (error?.code === 'demo_generation_conflict') {
            uploadedCount = 0;
            break;
          }
        } finally {
          releasePreviewUrl(previewUrl);
        }
      }
    } finally {
      if (mountedRef.current) {
        setUploading(null);
        setUploadErrors(errors);
        const message = uploadSuccessMessage(uploadedCount, files.length, errors.length);
        if (message) setStatus(message);
      }
      release();
    }
  }

  async function saveAlt(image) {
    if (readOnly || !acquire('alt', image.id)) return;
    resetFeedback();
    const draft = Object.hasOwn(altDrafts, image.id) ? altDrafts[image.id] : image.alt;
    const { errors, values } = validateImageAltFields({ alt: draft });
    if (errors.alt) {
      if (mountedRef.current) {
        setAltErrors((current) => ({ ...current, [image.id]: errors.alt }));
      }
      release();
      return;
    }
    if (mountedRef.current) {
      setAltErrors((current) => {
        if (!Object.hasOwn(current, image.id)) return current;
        const next = { ...current };
        delete next[image.id];
        return next;
      });
    }
    try {
      const updated = await admin.updateImageAlt(productId, image.id, values.alt, { generation });
      if (!mountedRef.current) return;
      onImagesChange(images.map((item) => (item.id === updated.id ? updated : item)));
      setAltDrafts((current) => ({ ...current, [image.id]: updated.alt }));
      setStatus('Описание фотографии сохранено.');
    } catch (error) {
      if (mountedRef.current) {
        setActionError(adminErrorMessage(
          error, 'Не удалось сохранить описание фотографии. Повторите попытку.',
        ));
      }
    } finally {
      release();
    }
  }

  async function applyOrder(nextImages, successMessage, button) {
    if (readOnly || !acquire('reorder')) return;
    reorder.rememberFocus(button);
    resetFeedback();
    try {
      const ordered = await admin.reorderImages(productId, nextImages.map((item) => item.id), { generation });
      if (!mountedRef.current) return;
      onImagesChange(ordered);
      setOrderMessage(successMessage);
    } catch (error) {
      if (mountedRef.current) {
        setActionError(adminErrorMessage(
          error, 'Не удалось сохранить порядок фотографий. Повторите попытку.',
        ));
      }
    } finally {
      release();
    }
  }

  function moveImage(index, target, button) {
    if (index < 0 || target < 0 || target >= images.length || index === target) return;
    const next = [...images];
    const [image] = next.splice(index, 1);
    next.splice(target, 0, image);
    applyOrder(next, 'Порядок фотографий сохранён.', button);
  }

  function makeCover(image, index, button) {
    if (index === 0) return;
    const next = [image, ...images.filter((item) => item.id !== image.id)];
    applyOrder(next, 'Фотография выбрана обложкой.', button);
  }

  async function deleteImage(image, index) {
    if (readOnly || busyRef.current) return;
    const title = image.alt || `фотографию ${index + 1}`;
    const question = image.alt
      ? `Удалить фотографию «${image.alt}»? Это действие нельзя отменить.`
      : `Удалить фотографию ${index + 1}? Это действие нельзя отменить.`;
    if (!window.confirm(question)) return;
    if (!acquire('delete', image.id)) return;
    resetFeedback();
    try {
      await admin.deleteImage(productId, image.id, { generation });
      if (!mountedRef.current) return;
      onImagesChange(images.filter((item) => item.id !== image.id));
      setAltDrafts((current) => {
        if (!Object.hasOwn(current, image.id)) return current;
        const next = { ...current };
        delete next[image.id];
        return next;
      });
      setStatus('Фотография удалена.');
    } catch (error) {
      if (mountedRef.current) {
        setActionError(adminErrorMessage(
          error, `Не удалось удалить фотографию «${title}». Повторите попытку.`,
        ));
      }
    } finally {
      release();
    }
  }

  if (readOnly) {
    return (
      <section className="admin-panel admin-form-section admin-photos" aria-labelledby="product-photos-title">
        <div className="admin-section-head">
          <h2 id="product-photos-title">Фотографии</h2>
          <span className="admin-meta">Просмотр</span>
        </div>
        {images.length > 0 ? (
          <ul className="admin-photo-grid" aria-label="Фотографии товара">
            {images.map((image, index) => (
              <li key={image.id} className={index === 0 ? 'admin-photo-item admin-photo-cover' : 'admin-photo-item'}>
                <figure>
                  <img src={image.src} alt={image.alt} width={image.width} height={image.height} />
                  <figcaption>
                    {index === 0 && <span className="admin-cover-badge">Обложка</span>}
                    {image.alt}
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        ) : (
          <p className="admin-hint">Фотографии ещё не добавлены.</p>
        )}
        <p className="admin-hint">В демо-режиме фотографии доступны только для просмотра.</p>
      </section>
    );
  }

  const busy = pending !== '';
  const limitReached = images.length >= adminLimits.imagesMax;

  return (
    <section
      className="admin-panel admin-form-section admin-photos"
      aria-labelledby="product-photos-title"
      aria-busy={busy}
    >
      <div className="admin-section-head">
        <h2 id="product-photos-title">Фотографии</h2>
        <span className="admin-meta">{images.length} из {adminLimits.imagesMax}</span>
      </div>
      <p className="admin-hint">
        Выберите фотографии в формате JPEG, PNG или WebP до 20 МБ. Перед загрузкой они
        уменьшаются до 2000 px по длинной стороне и преобразуются в WebP (до 5 МБ).
        Меняйте порядок перетаскиванием за ручку или стрелками. Первое фото — обложка.
      </p>

      <div className="admin-photo-upload">
        <label className="tool-field">
          Добавить фотографии
          <input
            type="file"
            accept={acceptValue}
            multiple
            disabled={busy || limitReached}
            aria-describedby="admin-photo-limits"
            onChange={handleFiles}
          />
        </label>
        <small id="admin-photo-limits" className="admin-hint">
          До {adminLimits.imagesMax} фотографий у товара. Можно выбрать несколько файлов сразу.
        </small>
        {limitReached && (
          <p className="admin-hint" role="note">
            Достигнут лимит: {adminLimits.imagesMax} фотографий. Удалите одну, чтобы добавить новую.
          </p>
        )}
      </div>

      {uploading && (
        <p className="admin-hint" role="status">
          {uploading.phase === 'prepare'
            ? `Обрабатываем «${uploading.name}»…`
            : `Загружаем «${uploading.name}»… (${uploading.index} из ${uploading.total})`}
        </p>
      )}
      {!uploading && status && <p className="admin-success" role="status">{status}</p>}
      <p className="visually-hidden" role="status">{orderMessage}</p>
      {actionError && <p className="tool-error admin-form-error" role="alert">{actionError}</p>}
      {uploadErrors.length > 0 && (
        <div className="tool-error admin-form-error admin-upload-errors" role="alert">
          <p>Не удалось загрузить {uploadErrors.length === 1 ? 'фотографию' : 'фотографии'}:</p>
          <ul>
            {uploadErrors.map((item, index) => (
              <li key={`${item.name}-${index}`}>«{item.name}» — {item.message}</li>
            ))}
          </ul>
        </div>
      )}

      {images.length === 0 && !uploading ? (
        <p className="admin-hint">Фотографии ещё не добавлены.</p>
      ) : (
        <ul className="admin-photo-grid" aria-label="Фотографии товара">
          {images.map((image, index) => {
            const draft = Object.hasOwn(altDrafts, image.id) ? altDrafts[image.id] : image.alt;
            const savingAlt = pending === 'alt' && pendingImageId === image.id;
            return (
              <li key={image.id} {...reorder.item(image.id)}
                className={index === 0 ? 'admin-photo-item admin-photo-cover' : 'admin-photo-item'}>
                <figure>
                  <img src={image.src} alt={image.alt} width={image.width} height={image.height} />
                  {images.length > 1 && (
                    <span className="admin-drag-handle admin-icon-button" aria-hidden="true"
                      data-disabled={busy} title="Перетащить фотографию" {...reorder.handle(image.id, busy)}>
                      <Icon name="grip" />
                    </span>
                  )}
                  <figcaption>
                    {index === 0 && <span className="admin-cover-badge">Обложка</span>}
                    <span className="admin-photo-number">Фотография {index + 1}</span>
                  </figcaption>
                </figure>
                <div className="admin-field admin-photo-alt">
                  <label className="tool-field">
                    Описание фотографии
                    <input
                      value={draft}
                      disabled={busy}
                      aria-invalid={altErrors[image.id] ? 'true' : undefined}
                      aria-describedby={altErrors[image.id] ? `photo-alt-error-${image.id}` : undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setAltDrafts((current) => ({ ...current, [image.id]: value }));
                        if (altErrors[image.id]) {
                          setAltErrors((current) => {
                            const next = { ...current };
                            delete next[image.id];
                            return next;
                          });
                        }
                        setActionError('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return;
                        event.preventDefault();
                        if (draft !== image.alt) saveAlt(image);
                      }}
                    />
                  </label>
                  {altErrors[image.id] && (
                    <small className="tool-error" id={`photo-alt-error-${image.id}`}>
                      {altErrors[image.id]}
                    </small>
                  )}
                  <button
                    type="button"
                    className="tool-secondary admin-small"
                    disabled={busy || draft === image.alt}
                    onClick={() => saveAlt(image)}
                  >
                    {savingAlt ? 'Сохраняем…' : 'Сохранить подпись'}
                  </button>
                </div>
                <button type="button" className="tool-secondary admin-small"
                  disabled={index === 0} aria-disabled={busy || undefined}
                  onClick={(event) => makeCover(image, index, event.currentTarget)}>
                  Сделать обложкой
                </button>
                <div className="admin-photo-actions">
                  <button
                    type="button"
                    className="tool-secondary admin-icon-button"
                    data-order-control disabled={index === 0} aria-disabled={busy || undefined}
                    aria-label="Влево" title="Переместить влево"
                    onClick={(event) => moveImage(index, index - 1, event.currentTarget)}
                  >
                    <Icon name="left" />
                  </button>
                  <button
                    type="button"
                    className="tool-secondary admin-icon-button"
                    data-order-control disabled={index === images.length - 1} aria-disabled={busy || undefined}
                    aria-label="Вправо" title="Переместить вправо"
                    onClick={(event) => moveImage(index, index + 1, event.currentTarget)}
                  >
                    <Icon name="arrow" />
                  </button>
                  <button
                    type="button"
                    className="tool-secondary admin-icon-button admin-danger"
                    disabled={busy}
                    aria-label="Удалить" title="Удалить фотографию"
                    onClick={() => deleteImage(image, index)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              </li>
            );
          })}
          {uploading?.previewUrl && (
            <li className="admin-photo-item admin-photo-uploading">
              <figure>
                <img src={uploading.previewUrl} alt={`Предпросмотр: ${uploading.name}`} />
                <figcaption>Загружаем «{uploading.name}»…</figcaption>
              </figure>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
