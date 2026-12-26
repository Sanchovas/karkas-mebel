import { useEffect, useState } from 'react';

const mobileNavigationQuery = '(max-width: 59rem)';

export function useMobileNavigation() {
  const [mobile, setMobile] = useState(() => window.matchMedia(mobileNavigationQuery).matches);
  useEffect(() => {
    const query = window.matchMedia(mobileNavigationQuery);
    const update = () => setMobile(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return mobile;
}

export default function MenuToggle({ ref, expanded, controls, label, onClick, onBlur }) {
  return (
    <button ref={ref} className="menu-toggle" type="button" aria-expanded={expanded}
      aria-controls={controls} aria-label={label ?? (expanded ? 'Закрыть меню' : 'Открыть меню')}
      onClick={onClick} onBlur={onBlur}>
      <span className="menu-icon" aria-hidden="true" />
    </button>
  );
}
