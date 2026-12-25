import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../data/auth';
import { adminLoginPath } from '../domain/admin';

export default function RequireAdmin({ children }) {
  const { status, error, notice, restore } = useAuth();
  const location = useLocation();

  if (status === 'loading' || status === 'idle') {
    return (
      <div className="admin-state">
        <p role="status">Проверяем сессию…</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="admin-state">
        <p className="eyebrow">Администрирование</p>
        <h1 tabIndex={-1}>Панель недоступна</h1>
        <p role="alert">{error?.message || 'Не удалось проверить сессию. Повторите попытку.'}</p>
        <button type="button" className="button" onClick={() => { restore().catch(() => {}); }}>
          Повторить
        </button>
      </div>
    );
  }

  if (status !== 'authenticated') {
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={adminLoginPath(from)} replace state={notice ? { notice } : undefined} />;
  }

  return children ?? <Outlet />;
}
