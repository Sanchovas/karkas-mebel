import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { useLocation } from 'react-router-dom';

const UnsavedChangesContext = createContext(null);

const defaultMessage = 'Есть несохранённые изменения. Уйти без сохранения?';

export function UnsavedChangesProvider({ children }) {
  const guardsRef = useRef(new Map());
  const location = useLocation();
  const currentHrefRef = useRef(window.location.href);
  const historyStateRef = useRef(window.history.state);
  const currentIndexRef = useRef(
    Number.isInteger(window.history.state?.idx) ? window.history.state.idx : null,
  );
  const ignorePopRef = useRef(false);

  const isDirty = useCallback(() => {
    for (const guard of guardsRef.current.values()) {
      if (guard.dirty) return true;
    }
    return false;
  }, []);

  const message = useCallback(() => {
    for (const guard of guardsRef.current.values()) {
      if (guard.dirty) return guard.message || defaultMessage;
    }
    return defaultMessage;
  }, []);

  const discardAll = useCallback(() => {
    for (const guard of guardsRef.current.values()) {
      guard.discard?.();
    }
  }, []);

  const confirmDiscard = useCallback(() => {
    if (!isDirty()) return true;
    if (!window.confirm(message())) return false;
    discardAll();
    return true;
  }, [discardAll, isDirty, message]);

  const register = useCallback((id, guard) => {
    if (guard) guardsRef.current.set(id, guard);
    else guardsRef.current.delete(id);
  }, []);

  useEffect(() => {
    currentHrefRef.current = window.location.href;
    historyStateRef.current = window.history.state;
    if (Number.isInteger(window.history.state?.idx)) {
      currentIndexRef.current = window.history.state.idx;
    }
  }, [location]);

  useLayoutEffect(() => {
    function rememberCurrentEntry() {
      currentHrefRef.current = window.location.href;
      historyStateRef.current = window.history.state;
      if (Number.isInteger(window.history.state?.idx)) {
        currentIndexRef.current = window.history.state.idx;
      }
    }

    function handlePopState(event) {
      if (ignorePopRef.current) {
        event.stopImmediatePropagation();
        ignorePopRef.current = false;
        rememberCurrentEntry();
        return;
      }
      if (!isDirty()) {
        rememberCurrentEntry();
        return;
      }
      if (window.confirm(message())) {
        discardAll();
        rememberCurrentEntry();
        return;
      }

      event.stopImmediatePropagation();
      const nextIndex = window.history.state?.idx;
      const previousIndex = currentIndexRef.current;
      if (Number.isInteger(nextIndex) && Number.isInteger(previousIndex)
          && nextIndex !== previousIndex) {
        ignorePopRef.current = true;
        window.history.go(previousIndex - nextIndex);
        return;
      }
      window.history.pushState(historyStateRef.current, '', currentHrefRef.current);
    }

    function handleBeforeUnload(event) {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = '';
    }

    function handleClick(event) {
      if (!isDirty() || event.defaultPrevented) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!anchor || anchor.hasAttribute('download') || anchor.classList.contains('skip-link')) return;
      if (anchor.target && anchor.target !== '_self') return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.href === window.location.href) return;
      if (!window.confirm(message())) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      discardAll();
    }

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('click', handleClick, true);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleClick, true);
    };
  }, [discardAll, isDirty, message]);

  const value = useMemo(() => ({ register, confirmDiscard }), [confirmDiscard, register]);

  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
    </UnsavedChangesContext.Provider>
  );
}

export function useUnsavedChanges({ dirty, message, onDiscard }) {
  const context = useContext(UnsavedChangesContext);
  const id = useId();
  const latestRef = useRef({ dirty, message, onDiscard });
  latestRef.current = { dirty, message, onDiscard };

  useEffect(() => {
    if (!context) return undefined;
    context.register(id, {
      get dirty() { return Boolean(latestRef.current.dirty); },
      get message() { return latestRef.current.message; },
      discard: () => latestRef.current.onDiscard?.(),
    });
    return () => context.register(id, null);
  }, [context, id]);

  return context;
}

export function useUnsavedChangesConfirmation() {
  return useContext(UnsavedChangesContext)?.confirmDiscard;
}
