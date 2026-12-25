import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { auth as authAdapter, initialSession } from '#auth-adapter';
import { setAdminUnauthorizedHandler } from './admin-session';

const AuthContext = createContext(null);

function sessionState(session) {
  return {
    status: session?.authenticated ? 'authenticated' : 'unauthenticated',
    admin: session?.authenticated ? session.admin : null,
    demo: Boolean(session?.demo),
    error: null,
    notice: '',
  };
}

const initialState = initialSession
  ? sessionState(initialSession)
  : { status: 'loading', admin: null, demo: false, error: null, notice: '' };

export function AuthProvider({ children }) {
  const [state, setState] = useState(initialState);
  const requestRef = useRef(null);
  const restoreTokenRef = useRef(0);
  const mountedRef = useRef(true);

  const restore = useCallback(async () => {
    if (initialSession) {
      const next = sessionState(initialSession);
      setState(next);
      return initialSession;
    }
    if (requestRef.current) return requestRef.current;

    const token = ++restoreTokenRef.current;
    setState((current) => ({ ...current, status: 'loading', error: null }));
    const promise = authAdapter.getSession()
      .then((session) => {
        if (mountedRef.current && token === restoreTokenRef.current) setState(sessionState(session));
        return session;
      }, (error) => {
        if (mountedRef.current && token === restoreTokenRef.current) {
          setState({ status: 'error', admin: null, demo: false, error, notice: '' });
        }
        throw error;
      })
      .finally(() => {
        if (requestRef.current === promise) requestRef.current = null;
      });
    requestRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (!initialSession) restore().catch(() => {});
    return () => {
      mountedRef.current = false;
    };
  }, [restore]);

  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      if (!mountedRef.current) return;
      setState((current) => {
        if (current.demo) return current;
        return {
          status: 'unauthenticated',
          admin: null,
          demo: false,
          error: null,
          notice: 'Сессия истекла. Войдите снова.',
        };
      });
    });
    return () => setAdminUnauthorizedHandler(null);
  }, []);

  const login = useCallback(async (credentials) => {
    const session = await authAdapter.login(credentials);
    restoreTokenRef.current += 1;
    requestRef.current = null;
    if (mountedRef.current) setState(sessionState(session));
    return session;
  }, []);

  const logout = useCallback(async () => {
    const result = await authAdapter.logout();
    restoreTokenRef.current += 1;
    requestRef.current = null;
    if (mountedRef.current) {
      setState({
        status: 'unauthenticated',
        admin: null,
        demo: false,
        error: null,
        notice: result?.expired
          ? 'Сессия истекла. Войдите снова.'
          : 'Вы вышли из административного раздела.',
      });
    }
    return result;
  }, []);

  const value = useMemo(() => ({
    ...state,
    restore,
    login,
    logout,
  }), [state, restore, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
