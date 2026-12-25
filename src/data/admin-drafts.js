const draftPrefix = import.meta.env.MODE === 'demo' ? 'karkas:demo-admin-draft:' : 'karkas:admin-draft:';

function sessionStorageOrNull() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readAdminDraft(name, generation) {
  const storage = sessionStorageOrNull();
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${draftPrefix}${name}`);
    if (raw === null) return null;
    const stored = JSON.parse(raw);
    if (import.meta.env.MODE !== 'demo') return stored;
    if (stored && Object.hasOwn(stored, 'generation')) {
      return stored.generation === generation ? stored.value : null;
    }
    return generation === 0 ? stored : null;
  } catch {
    return null;
  }
}

export function writeAdminDraft(name, value, generation) {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    const stored = import.meta.env.MODE === 'demo' ? { generation, value } : value;
    storage.setItem(`${draftPrefix}${name}`, JSON.stringify(stored));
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

export function clearDemoAdminDrafts() {
  if (import.meta.env.MODE !== 'demo') return;
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    for (const key of Object.keys(storage)) {
      if (key.startsWith(draftPrefix)) storage.removeItem(key);
    }
  } catch {
    // Saving may be disabled in the current browser.
  }
}
