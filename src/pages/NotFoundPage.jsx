import HomeLink from '../ui/HomeLink';
import Icon from '../ui/Icon';

export default function NotFoundPage() {
  return (
    <div className="container not-found">
      <h1>Страница не найдена</h1>
      <HomeLink className="button">На главную <Icon name="arrow" /></HomeLink>
    </div>
  );
}
