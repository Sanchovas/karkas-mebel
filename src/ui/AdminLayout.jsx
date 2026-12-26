import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../data/auth';
import { authErrorMessage } from '../data/auth-contract';
import { useUnsavedChangesConfirmation } from '../data/unsaved-changes';
import Icon from './Icon';

const navigation = [
  { to: '/admin', label: 'Обзор', end: true },
  { to: '/admin/products', label: 'Товары' },
  { to: '/admin/categories', label: 'Категории' },
  { to: '/admin/requests', label: 'Заявки' },
];

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="КАРКАС МЕБЕЛЬ — на главную">
      <span className="brand-mark"><Icon name="logo" /></span>
      <span>КАРКАС <span className="brand-divider">//</span> МЕБЕЛЬ</span>
    </Link>
  );
}

function revealNavLink(event) {
  const nav = event.currentTarget;
  if (nav.scrollWidth <= nav.clientWidth) return;
  const bounds = nav.getBoundingClientRect();
  const link = event.target.getBoundingClientRect();
  if (link.left < bounds.left) nav.scrollLeft += link.left - bounds.left;
  else if (link.right > bounds.right) nav.scrollLeft += link.right - bounds.right;
}

function AdminLayoutContent() {
  const { pathname, search, hash } = useLocation();
  const { status, demo, admin, logout } = useAuth();
  const confirmDiscard = useUnsavedChangesConfirmation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mainRef = useRef(null);
  const focusedHeadingRef = useRef(null);
  const previousPathnameRef = useRef(pathname);
  const isLogin = pathname === '/admin/login' || pathname.startsWith('/admin/login/');

  useEffect(() => {
    if (previousPathnameRef.current === pathname) return undefined;
    previousPathnameRef.current = pathname;

    function focusHeading() {
      const heading = mainRef.current?.querySelector('h1');
      if (!heading) return false;
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
      focusedHeadingRef.current = heading;
      return true;
    }

    const observer = new MutationObserver(() => {
      if (focusedHeadingRef.current?.isConnected) return;
      const active = document.activeElement;
      if (active && active !== document.body) {
        focusedHeadingRef.current = null;
        observer.disconnect();
        return;
      }
      focusHeading();
    });

    focusHeading();
    if (!mainRef.current) return () => observer.disconnect();
    observer.observe(mainRef.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pathname]);

  async function handleLogout() {
    if (inFlight.current) return;
    if (confirmDiscard && !confirmDiscard()) return;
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
    <div className="admin-shell">
      <Link className="skip-link" to={{ pathname, search, hash: '#admin-content' }}>К содержанию</Link>
      <header className="admin-header">
        <div className="container admin-header-inner">
          <Brand />
          <div className="admin-header-actions">
            {status === 'authenticated' && (
              <span className="admin-mode-badge">{demo ? 'Демо-режим' : 'Серверный режим'}</span>
            )}
            <Link className="admin-site-link" to="/">На сайт</Link>
            {status === 'authenticated' && !demo && (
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
        </div>
      </header>
      {error && <div className="container"><p className="tool-error admin-form-error" role="alert">{error}</p></div>}
      {isLogin ? (
        <main ref={mainRef} id="admin-content" className="admin-main" tabIndex={-1}>
          <Outlet />
        </main>
      ) : (
        <div className="container admin-layout">
          {status === 'authenticated' && (
            <nav className="admin-nav" aria-label="Разделы администрирования" onFocus={revealNavLink}>
              {navigation.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className="admin-nav-link">
                  {item.label}
                </NavLink>
              ))}
            </nav>
          )}
          <main ref={mainRef} id="admin-content" className="admin-main" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      )}
    </div>
  );
}

export default function AdminLayout() {
  return <AdminLayoutContent />;
}
