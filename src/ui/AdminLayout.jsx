import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../data/auth';
import Icon from './Icon';

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="КАРКАС МЕБЕЛЬ — на главную">
      <span className="brand-mark"><Icon name="logo" /></span>
      <span>КАРКАС <span className="brand-divider">//</span> МЕБЕЛЬ</span>
    </Link>
  );
}

export default function AdminLayout() {
  const { pathname, search, hash } = useLocation();
  const { status, demo } = useAuth();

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
          </div>
        </div>
      </header>
      <main id="admin-content" className="admin-main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
