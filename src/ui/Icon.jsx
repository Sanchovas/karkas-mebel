const paths = {
  logo: 'M3 3h18v18H3zM12 3v18M9 10v4m6-4v4',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  left: 'M20 12H5m6-6-6 6 6 6',
  up: 'M12 20V5m-6 6 6-6 6 6',
  down: 'M12 4v15m-6-6 6 6 6-6',
  grip: 'M8 5h2m4 0h2m-8 7h2m4 0h2m-8 7h2m4 0h2',
  trash: 'M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7',
  edit: 'm4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4',
  logout: 'M11 4H4v16h7m-2-8h11m-4-4 4 4-4 4',
  chevron: 'm6 9 6 6 6-6',
  check: 'm5 12 4 4L19 6',
  external: 'M6 18 18 6M8 6h10v10',
  menu: 'M4 8h16M4 16h16',
  close: 'M6 6l12 12M18 6 6 18',
  heart: 'M20.8 5.9a5.2 5.2 0 0 0-7.4 0L12 7.3l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4l1.4 1.4L12 22l7.4-7.3 1.4-1.4a5.2 5.2 0 0 0 0-7.4Z',
  filters: 'M4 7h16M4 17h16M9 4v6m6 4v6',
  built: 'M2 21V3h20v18M5 21V6h14v15M12 6v15m-3-9v3m6-3v3M2 21h20',
  walk: 'M2 4h20v16H2zM14 4v16m0-7h8M5 8h6m-3 0v3l-3 3h6l-3-3',
  media: 'M2 15h20v5H2zM3 5h11v7H3zM17 4h5v11m-5-5h5M7 15v5m8-5v5',
};

export default function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
