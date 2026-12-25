import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useFavorites } from '../data/favorites';
import HomeLink from './HomeLink';
import Icon from './Icon';

const links = [
  { section: 'process', label: 'Этапы работы' },
];

const projectLinks = [
  { to: '/configurator', label: 'Конфигуратор' },
  { to: '/calculator', label: 'Калькулятор' },
];

function Brand() {
  return (
    <HomeLink className="brand" aria-label="КАРКАС МЕБЕЛЬ — главная">
      <span className="brand-mark"><Icon name="logo" /></span>
      <span>КАРКАС <span className="brand-divider">//</span> МЕБЕЛЬ</span>
    </HomeLink>
  );
}

function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef(null);
  const { ids } = useFavorites();
  const { key } = useLocation();

  useEffect(() => { setMenuOpen(false); }, [key]);

  function closeOnEscape(event) {
    if (event.key === 'Escape' && menuOpen) {
      setMenuOpen(false);
      menuButton.current.focus();
    }
  }

  return (
    <header className="site-header" onKeyDown={closeOnEscape}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
      }}>
      <div className="container header-inner">
        <Brand />
        <div className="header-controls">
          <NavLink className="header-favorites" to="/favorites" aria-label={`Избранное — ${ids.length}`}
            onClick={() => setMenuOpen(false)}>
            <Icon name="heart" /> <span>{ids.length}</span>
          </NavLink>
          <button ref={menuButton} className="menu-toggle" type="button" aria-expanded={menuOpen}
            aria-controls="primary-navigation" aria-label={menuOpen ? 'Закрыть меню' : 'Открыть меню'}
            onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name={menuOpen ? 'close' : 'menu'} />
            <span>{menuOpen ? 'Закрыть' : 'Меню'}</span>
          </button>
        </div>
        <nav className="header-nav" id="primary-navigation" aria-label="Основная навигация"
          data-open={menuOpen}>
          <NavLink to="/catalog" onClick={() => setMenuOpen(false)}>Каталог</NavLink>
          {projectLinks.map(({ to, label }) => (
            <NavLink key={to} to={to} onClick={() => setMenuOpen(false)}>{label}</NavLink>
          ))}
          {links.map(({ section, label }) => (
            <HomeLink key={section} section={section} onClick={() => setMenuOpen(false)}>{label}</HomeLink>
          ))}
          <HomeLink className="header-about" section="contact" onClick={() => setMenuOpen(false)}>
            О проекте <Icon name="external" />
          </HomeLink>
        </nav>
      </div>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <Brand />
        <nav aria-label="Навигация в подвале">
          <Link to="/catalog">Каталог</Link>
          <Link to="/favorites">Избранное</Link>
          {projectLinks.map(({ to, label }) => <Link key={to} to={to}>{label}</Link>)}
          <Link to="/contacts">Заявка</Link>
          {import.meta.env.MODE === 'demo' && <Link to="/admin">Демо-админка</Link>}
          {links.map(({ section, label }) => (
            <HomeLink key={section} section={section}>{label}</HomeLink>
          ))}
        </nav>
        <p>Демонстрационный сайт для портфолио</p>
      </div>
    </footer>
  );
}

export default function SiteLayout() {
  const { key, pathname, search, hash } = useLocation();
  const previous = useRef(null);

  useEffect(() => {
    const last = previous.current;
    previous.current = { pathname, search, hash };
    if (last?.pathname === pathname && last.search !== search && (!hash || last.hash === hash)) return;
    const target = hash && document.getElementById(hash.slice(1));
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView();
    } else if (last?.pathname !== pathname || last.hash) {
      window.scrollTo(0, 0);
      if (last && last.pathname !== pathname) {
        document.getElementById('main-content').focus({ preventScroll: true });
      }
    }
  }, [key, pathname, search, hash]);

  return (
    <>
      <Link className="skip-link" to={{ pathname, search, hash: '#main-content' }}>К содержанию</Link>
      <SiteHeader />
      <main id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <SiteFooter />
    </>
  );
}
