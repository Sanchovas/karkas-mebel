import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import { useFavorites } from '../data/favorites';
import HomeLink from './HomeLink';
import Icon from './Icon';
import MenuToggle, { useMobileNavigation } from './MenuToggle';
import { scrollPageTo, stopPageScroll } from './scroll';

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
  const mobile = useMobileNavigation();
  const menuButton = useRef(null);
  const { ids } = useFavorites();
  const { key, pathname } = useLocation();

  useEffect(() => { setMenuOpen(false); }, [key, mobile]);

  function closeOnEscape(event) {
    if (event.key === 'Escape' && !event.defaultPrevented && menuOpen) {
      event.preventDefault();
      setMenuOpen(false);
      menuButton.current.focus();
    }
  }

  function selectPage(event, to) {
    if (!mobile || !menuOpen || event.button !== 0 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (pathname === to) menuButton.current.focus();
    setMenuOpen(false);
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
            <Icon name="heart" /> <span aria-hidden="true">{ids.length > 99 ? '99+' : ids.length}</span>
          </NavLink>
          <MenuToggle ref={menuButton} expanded={menuOpen} controls="primary-navigation"
            onClick={() => setMenuOpen((open) => !open)} />
        </div>
        <nav className="header-nav" id="primary-navigation" aria-label="Основная навигация"
          data-open={menuOpen} inert={mobile && !menuOpen}>
          <NavLink to="/catalog" onClick={(event) => selectPage(event, '/catalog')}>Каталог</NavLink>
          {projectLinks.map(({ to, label }) => (
            <NavLink key={to} to={to} onClick={(event) => selectPage(event, to)}>{label}</NavLink>
          ))}
          {links.map(({ section, label }) => (
            <HomeLink key={section} section={section}>{label}</HomeLink>
          ))}
          <HomeLink className="header-about" section="contact">
            О проекте <Icon name="external" />
          </HomeLink>
        </nav>
      </div>
    </header>
  );
}

function SiteFooter() {
  function scrollToTop() {
    document.getElementById('main-content').focus({ preventScroll: true });
    scrollPageTo();
  }

  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <Brand />
        <nav className="footer-nav" aria-label="Навигация в подвале">
          <div className="footer-group">
            <h2>Мебель</h2>
            <Link to="/catalog">Каталог</Link>
            <Link to="/favorites">Избранное</Link>
          </div>
          <div className="footer-group">
            <h2>Проектирование</h2>
            {projectLinks.map(({ to, label }) => <Link key={to} to={to}>{label}</Link>)}
            {links.map(({ section, label }) => (
              <HomeLink key={section} section={section}>{label}</HomeLink>
            ))}
            <Link to="/contacts">Заявка</Link>
          </div>
          {import.meta.env.MODE === 'demo' && (
            <Link className="footer-admin" to="/admin">Демо-админка <Icon name="arrow" /></Link>
          )}
        </nav>
        <div className="footer-meta">
          <p>Демонстрационный сайт для портфолио</p>
          <button className="footer-top tool-secondary" type="button" onClick={scrollToTop}>
            Наверх <Icon name="up" />
          </button>
        </div>
      </div>
    </footer>
  );
}

export default function SiteLayout() {
  const { key, pathname, search, hash, state } = useLocation();
  const navigationType = useNavigationType();
  const previous = useRef(null);
  const mainRef = useRef(null);
  const scrollToTop = state?.scrollToTop;

  useEffect(() => {
    const last = previous.current;
    previous.current = { pathname, search, hash };
    const main = mainRef.current;
    stopPageScroll();
    if (hash) {
      function goToAnchor() {
        const target = document.getElementById(hash.slice(1));
        if (!target || !main.contains(target)) return false;
        target.focus({ preventScroll: true });
        target.scrollIntoView();
        return true;
      }

      if (goToAnchor()) return undefined;
      if (last && last.pathname !== pathname) main.focus({ preventScroll: true });
      const observer = new MutationObserver(() => {
        if (goToAnchor()) observer.disconnect();
      });
      observer.observe(main, { childList: true, subtree: true });
      return () => observer.disconnect();
    }

    if (pathname !== '/' && last?.pathname === pathname && last.search !== search) return;
    if (scrollToTop && last?.pathname === '/' && navigationType !== 'POP') {
      main.focus({ preventScroll: true });
      scrollPageTo();
      return stopPageScroll;
    }
    if (pathname === '/' || last?.pathname !== pathname || last?.hash) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (last ? last.pathname !== pathname : navigationType !== 'POP') main.focus({ preventScroll: true });
    }
    return stopPageScroll;
  }, [key, pathname, search, hash, navigationType, scrollToTop]);

  return (
    <>
      <Link className="skip-link" to={{ pathname, search, hash: '#main-content' }}>К содержанию</Link>
      <SiteHeader />
      <main ref={mainRef} id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <SiteFooter />
    </>
  );
}
