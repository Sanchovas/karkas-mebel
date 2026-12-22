import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../data/auth';
import { authErrorMessage } from '../data/auth-contract';
import Icon from '../ui/Icon';

export default function AdminPage() {
  const { admin, demo, logout } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  async function handleLogout() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      await logout();
    } catch (logoutError) {
      setError(authErrorMessage(logoutError, 'Не удалось выйти. Повторите попытку.'));
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className="container admin-page">
      <div className="admin-page-head">
        <div>
          <p className="eyebrow">Администрирование</p>
          <h1>Панель управления</h1>
          <p className="admin-lead">Оболочка административного раздела КАРКАС 2.0.</p>
        </div>
        {!demo && (
          <div className="admin-account">
            <div>
              <span className="admin-account-label">Администратор</span>
              <strong>{admin?.email}</strong>
            </div>
            <button type="button" className="tool-secondary admin-logout" disabled={pending}
              onClick={handleLogout}>
              {pending ? 'Выходим…' : 'Выйти'}
            </button>
          </div>
        )}
      </div>

      {error && <p className="tool-error admin-form-error" role="alert">{error}</p>}

      {demo ? (
        <section className="admin-panel admin-demo-panel" aria-labelledby="admin-demo-title">
          <h2 id="admin-demo-title">Открытая демо-админка</h2>
          <p>
            В статическом демо вход не требуется: раздел открыт без пароля и не обращается
            к серверному API.
          </p>
          <p>
            Редактирование каталога, изображения и заявки появятся на следующих этапах.
            Сейчас доступна только оболочка раздела.
          </p>
          <div className="tool-actions admin-demo-actions">
            <span className="admin-mode-badge">Демо-режим</span>
            <button type="button" className="tool-secondary" onClick={() => navigate('/catalog')}>
              Открыть каталог <Icon name="arrow" />
            </button>
          </div>
        </section>
      ) : (
        <div className="admin-grid">
          <section className="admin-panel admin-welcome" aria-labelledby="admin-welcome-title">
            <p className="eyebrow">Сессия активна</p>
            <h2 id="admin-welcome-title">Добро пожаловать</h2>
            <p>
              Доступ к защищённому разделу подтверждён сервером. Сессия сохраняется после
              перезагрузки страницы и завершается по кнопке выхода или по истечении срока.
            </p>
            <dl className="admin-session-list">
              <div><dt>E-mail</dt><dd>{admin?.email}</dd></div>
              <div><dt>Режим</dt><dd>Серверный</dd></div>
              <div><dt>Срок сессии</dt><dd>12 часов</dd></div>
            </dl>
          </section>
          <section className="admin-panel" aria-labelledby="admin-next-title">
            <p className="eyebrow">Следующий этап</p>
            <h2 id="admin-next-title">Разделы в разработке</h2>
            <p>
              Редактирование каталога, загрузка изображений и просмотр заявок появятся позже.
              В этой версии реализованы вход, выход и защита административного контура.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}
