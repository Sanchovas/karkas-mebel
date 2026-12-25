const draftPrefix = 'karkas:admin-draft:';

function sessionStorageOrNull() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readAdminDraft(name) {
  const storage = sessionStorageOrNull();
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${draftPrefix}${name}`);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function writeAdminDraft(name, value) {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    storage.setItem(`${draftPrefix}${name}`, JSON.stringify(value));
  } catch {
    // Черновик — вспомогательная возможность; ограничения хранилища не должны ломать форму.
  }
}

export function clearAdminDraft(name) {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    storage.removeItem(`${draftPrefix}${name}`);
  } catch {
    // Игнорируем недоступность sessionStorage.
  }
}
