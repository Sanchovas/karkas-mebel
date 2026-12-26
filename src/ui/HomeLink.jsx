import { Link, useLocation } from 'react-router-dom';
import { scrollPageTo } from './scroll';

export default function HomeLink({ section, onClick, ...props }) {
  const { pathname, search, hash } = useLocation();

  function followHome(event) {
    onClick?.(event);
    if (section || pathname !== '/' || search || hash || event.defaultPrevented || event.button !== 0 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    document.getElementById('main-content').focus({ preventScroll: true });
    scrollPageTo();
  }

  return <Link to={{ pathname: '/', hash: section ? `#${section}` : '' }}
    state={section ? undefined : { scrollToTop: true }} {...props} onClick={followHome} />;
}
