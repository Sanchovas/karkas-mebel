import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import HomeLink from './HomeLink';
import Icon from './Icon';

const links = [
  { section: 'categories', label: 'Категории' },
  { section: 'products', label: 'Изделия' },
  { section: 'design', label: 'Проектирование' },
  { section: 'process', label: 'Этапы работы' },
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
  const { key } = useLocation();

  useEffect(() => { setMenuOpen(false); }, [key]);

  function closeOnEscape(event) {
    if (event.key === 'Escape' && menuOpen) {
      setMenuOpen(false);
      menuButton.current.focus();
    }
  }

  return (
    <header className="site-header" onKeyDown={closeOnEscape}>
      <div className="container header-inner">
        <Brand />
        <button ref={menuButton} className="menu-toggle" type="button" aria-expanded={menuOpen}
          aria-controls="primary-navigation" onClick={() => setMenuOpen(!menuOpen)}>
          <Icon name={menuOpen ? 'close' : 'menu'} />
          <span>{menuOpen ? 'Закрыть' : 'Меню'}</span>
        </button>
        <nav className="header-nav" id="primary-navigation" aria-label="Основная навигация"
          data-open={menuOpen}>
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
  const { key, hash } = useLocation();

  useEffect(() => {
    const target = hash && document.getElementById(hash.slice(1));
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView();
    } else {
      window.scrollTo(0, 0);
    }
  }, [key, hash]);

  return (
    <>
      <HomeLink className="skip-link" section="main-content">К содержанию</HomeLink>
      <SiteHeader />
      <main id="main-content" tabIndex={-1}>
        <Outlet />
      </main>
      <SiteFooter />
    </>
  );
}
