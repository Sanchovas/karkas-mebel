import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useAuth } from '../data/auth';
import { authErrorMessage } from '../data/auth-contract';
import { useUnsavedChangesConfirmation } from '../data/unsaved-changes';
import Icon from './Icon';
import MenuToggle, { useMobileNavigation } from './MenuToggle';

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

function AdminLayoutContent() {
  const { key, pathname, search, hash } = useLocation();
  const navigationType = useNavigationType();
  const { status, demo, admin, logout } = useAuth();
  const confirmDiscard = useUnsavedChangesConfirmation();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [menuPath, setMenuPath] = useState(null);
  const mobile = useMobileNavigation();
  const menuOpen = mobile && menuPath === pathname;
  const menuToggle = useRef(null);
  const menuNav = useRef(null);
  const inFlight = useRef(false);
  const mainRef = useRef(null);
  const isLogin = pathname === '/admin/login' || pathname.startsWith('/admin/login/');

  useEffect(() => { setMenuPath(null); }, [mobile, pathname]);

  useLayoutEffect(() => {
    if (hash !== '#admin-content') return;
    mainRef.current.focus({ preventScroll: true });
    mainRef.current.scrollIntoView();
  }, [key, hash]);

  useLayoutEffect(() => {
    if (hash || (navigationType === 'POP' && key === 'default')) return undefined;

    const main = mainRef.current;
    window.scrollTo({ top: 0, behavior: 'instant' });
    let target;
    function focusPage() {
      target = main.querySelector('h1') ?? main;
      if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }

    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (active !== target && active !== document.body) {
        observer.disconnect();
        return;
      }
      if (target === main || !target.isConnected) focusPage();
    });

    focusPage();
    observer.observe(main, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pathname]); // Search and fragment changes keep focus in the current page.

  function closeMenuOnEscape(event) {
    if (!menuOpen || event.defaultPrevented || event.key !== 'Escape') return;
    event.preventDefault();
    setMenuPath(null);
    menuToggle.current?.focus();
  }

  function closeMenuOnBlur(event) {
    if (!menuOpen || [menuToggle.current, menuNav.current].some((element) => element?.contains(event.relatedTarget))) return;
    setMenuPath(null);
  }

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
    <div className="admin-shell" onKeyDown={closeMenuOnEscape}>
      <Link className="skip-link" to={{ pathname, search, hash: '#admin-content' }}>К содержанию</Link>
      <header className="admin-header">
        <div className="container admin-header-inner">
          <Brand />
          <div className="admin-header-actions">
            {status === 'authenticated' && (
              <span className="admin-mode-badge">{demo ? 'Демо-режим' : 'Серверный режим'}</span>
            )}
            <Link className="admin-site-link" to="/" aria-label="На сайт" title="На сайт">
              <span>На сайт</span><Icon name="external" />
            </Link>
            {status === 'authenticated' && !demo && (
              <div className="admin-account">
                <div title={admin?.email}>
                  <span className="admin-account-label">Администратор</span>
                  <strong>{admin?.email}</strong>
                </div>
                <button type="button" className="tool-secondary admin-logout" disabled={pending}
                  aria-label={pending ? 'Выходим…' : 'Выйти'} title="Выйти"
                  onClick={handleLogout}>
                  <span>{pending ? 'Выходим…' : 'Выйти'}</span><Icon name="logout" />
                </button>
              </div>
            )}
            {status === 'authenticated' && !isLogin && (
              <MenuToggle ref={menuToggle} expanded={menuOpen} controls="admin-navigation"
                label="Разделы администрирования" onBlur={closeMenuOnBlur}
                onClick={() => setMenuPath(menuOpen ? null : pathname)} />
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
            <nav ref={menuNav} id="admin-navigation" className="admin-nav" data-open={menuOpen}
              aria-label="Разделы администрирования" inert={mobile && !menuOpen} onBlur={closeMenuOnBlur}>
              {navigation.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className="admin-nav-link"
                  onClick={(event) => {
                    if (menuOpen && pathname === item.to && event.button === 0 &&
                      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                      setMenuPath(null);
                      menuToggle.current?.focus();
                    }
                  }}>
                  {item.label}
                </NavLink>
              ))}
              <p className="admin-nav-session">
                {demo ? 'Демо-режим' : admin?.email}
              </p>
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
