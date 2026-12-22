import { Link } from 'react-router-dom';

export default function Breadcrumbs({ trail, current }) {
  return (
    <nav className="breadcrumbs" aria-label="Хлебные крошки">
      <ol>
        <li><Link to="/">Главная</Link></li>
        {trail?.map(({ to, label }) => <li key={to}><Link to={to}>{label}</Link></li>)}
        <li aria-current="page">{current}</li>
      </ol>
    </nav>
  );
}
