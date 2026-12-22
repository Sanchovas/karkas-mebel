import { useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../data/auth';
import { authErrorMessage } from '../data/auth-contract';
import { safeAdminRedirect, validateLoginForm } from '../domain/admin';
import Icon from '../ui/Icon';

const credentials = [
  ['Вход по паролю', 'Серверная сессия администратора действует 12 часов.'],
  ['Защищённые запросы', 'Изменяющие действия подтверждаются CSRF-токеном в памяти.'],
  ['Восстановление сессии', 'После перезагрузки доступ проверяется заново через сервер.'],
];

export default function AdminLoginPage() {
  const { status, demo, login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const notice = typeof location.state?.notice === 'string' ? location.state.notice : '';
  const next = safeAdminRedirect(new URLSearchParams(location.search).get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);

  function updateEmail(value) {
    setEmail(value);
    setFormError('');
    if (fieldErrors.email) setFieldErrors((current) => ({ ...current, email: undefined }));
  }

  function updatePassword(value) {
    setPassword(value);
    setFormError('');
    if (fieldErrors.password) setFieldErrors((current) => ({ ...current, password: undefined }));
  }

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    const checked = validateLoginForm({ email, password });
    setFieldErrors(checked.errors);
    if (Object.keys(checked.errors).length) {
      setFormError('');
      if (checked.errors.email) emailRef.current?.focus();
      else passwordRef.current?.focus();
      return;
    }

    inFlight.current = true;
    setPending(true);
    setFormError('');
    let destination = null;
    try {
      await login(checked.values);
      destination = next;
    } catch (error) {
      const message = error?.code === 'rate_limited' && error.retryAfter
        ? `${authErrorMessage(error, 'Не удалось войти. Повторите попытку.')} Повторите через ${error.retryAfter} с.`
        : authErrorMessage(error, 'Не удалось войти. Повторите попытку.');
      setFormError(message);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
    if (destination) navigate(destination, { replace: true });
  }

  if (demo) return <Navigate to="/admin" replace />;
  if (status === 'authenticated') return <Navigate to={next} replace />;

  return (
    <section className="admin-auth" aria-labelledby="admin-login-title">
      <div className="container admin-auth-inner">
        <div className="admin-auth-panel">
          <p className="eyebrow">Администрирование</p>
          <h1 id="admin-login-title">Вход в панель управления</h1>
          <p className="admin-lead">
            Введите e-mail и пароль администратора, чтобы открыть защищённый раздел КАРКАС 2.0.
          </p>
          {notice && <p className="admin-notice" role="status">{notice}</p>}
          <form className="tool-controls admin-form" noValidate aria-busy={pending} onSubmit={submit}>
            <label className="tool-field">
              E-mail
              <input ref={emailRef} type="email" name="email" autoComplete="username"
                value={email} disabled={pending} aria-invalid={fieldErrors.email ? 'true' : undefined}
                aria-describedby={fieldErrors.email ? 'admin-email-error' : undefined}
                onChange={(event) => updateEmail(event.target.value)} />
              {fieldErrors.email && (
                <small className="tool-error" id="admin-email-error">{fieldErrors.email}</small>
              )}
            </label>
            <label className="tool-field">
              Пароль
              <input ref={passwordRef} type="password" name="password" autoComplete="current-password"
                value={password} disabled={pending} aria-invalid={fieldErrors.password ? 'true' : undefined}
                aria-describedby={fieldErrors.password ? 'admin-password-error' : undefined}
                onChange={(event) => updatePassword(event.target.value)} />
              {fieldErrors.password && (
                <small className="tool-error" id="admin-password-error">{fieldErrors.password}</small>
              )}
            </label>
            {formError && <p className="tool-error admin-form-error" role="alert">{formError}</p>}
            <div className="tool-actions">
              <button type="submit" className="button admin-submit" disabled={pending}>
                {pending ? 'Входим…' : 'Войти'} <Icon name="arrow" />
              </button>
            </div>
          </form>
        </div>

        <aside className="admin-auth-aside" aria-labelledby="admin-aside-title">
          <p className="eyebrow">Закрытый раздел</p>
          <h2 id="admin-aside-title">Управление каталогом</h2>
          <p>
            Административная область предназначена для работы с каталогом, изображениями и заявками.
            В текущей версии доступны вход и оболочка раздела.
          </p>
          <ul className="admin-aside-list">
            {credentials.map(([title, description]) => (
              <li key={title}>
                <strong>{title}</strong>
                <span>{description}</span>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </section>
  );
}
