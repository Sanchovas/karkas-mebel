import heroDesktop from '../../assets/hero-desktop.webp';
import heroMobile from '../../assets/hero-mobile.webp';
import { Link } from 'react-router-dom';
import { catalogPath } from '../domain/catalog';
import Calculator from '../ui/Calculator';
import Configurator from '../ui/Configurator';
import Icon from '../ui/Icon';
import ProductCard from '../ui/ProductCard';

const categoryIcons = {
  'category-built': 'built',
  'category-walk': 'walk',
  'category-media': 'media',
};

const featuredIds = ['product-02', 'product-03', 'product-05'];

const steps = [
  { title: 'Обсуждение и замер', description: 'Фиксируем размеры, особенности помещения и задачи хранения.' },
  { title: 'Проект и материалы', description: 'Подбираем фасады и наполнение, согласуем чертёж и смету.' },
  { title: 'Изготовление', description: 'Раскраиваем детали, готовим кромки, проверяем комплектность.' },
  { title: 'Доставка и монтаж', description: 'Собираем изделие на месте, регулируем двери и механизмы.' },
];

export default function HomePage({ categories, products }) {
  const featuredProducts = featuredIds.map((id) => products.find((product) => product.id === id)).filter(Boolean);

  return (
    <>
      <section className="container hero" aria-labelledby="hero-title">
        <div className="hero-scene">
          <picture className="hero-picture">
            <source media="(max-width: 45rem)" srcSet={heroMobile} width="720" height="734" />
            <img className="hero-image" src={heroDesktop} alt="" width="1320" height="629" fetchPriority="high" />
          </picture>
          <div className="hero-copy">
            <p className="eyebrow hero-label">Корпусная мебель на заказ</p>
            <h1 id="hero-title">Мебель по <br />мерке дома</h1>
            <p className="hero-intro">
              Встроенные шкафы, гардеробные и системы хранения, спроектированные под ваше пространство.
            </p>
            <Link className="button button-light" to="/catalog">Смотреть изделия <Icon name="arrow" /></Link>
          </div>
        </div>
      </section>

      <section className="container category-section" aria-labelledby="categories">
        <h2 className="eyebrow" id="categories" tabIndex={-1}>Категории мебели</h2>
        <ul className="categories">
          {categories.map((category) => (
            <li key={category.id}>
              <Link className="category-link" to={catalogPath(category)}>
                <span className="category-icon"><Icon name={categoryIcons[category.id]} /></span>
                <span>{category.name}</span>
                <Icon name="arrow" />
              </Link>
            </li>
          ))}
        </ul>
        {!categories.length && <p>Категорий пока нет.</p>}
      </section>

      <section className="container section product-section" aria-labelledby="products">
        <div className="section-heading">
          <h2 id="products" tabIndex={-1}>Изделия в интерьере</h2>
          <p>Примеры компоновки, материалов и стоимости для трёх типов мебели.</p>
        </div>
        <div className="product-grid">
          {featuredProducts.map((product) => <ProductCard key={product.id} product={product} />)}
        </div>
        {!featuredProducts.length && <p>Изделий в подборке пока нет.</p>}
        <Link className="button home-catalog-link" to="/catalog">Смотреть весь каталог <Icon name="arrow" /></Link>
      </section>

      <section className="design-section" aria-labelledby="design">
        <div className="container">
          <div className="section-heading">
            <div className="design-heading">
              <p className="eyebrow">Индивидуальное проектирование</p>
              <h2 id="design" tabIndex={-1}>Снаружи и внутри —<br /> под вашу задачу</h2>
            </div>
            <p>Выберите тип мебели, материал и наполнение, чтобы посмотреть сочетание на схеме.</p>
          </div>
          <Configurator calculatorTo="/#calculate" />
        </div>
      </section>

      <section className="container section" aria-labelledby="calculate">
        <div className="section-heading">
          <h2 id="calculate" tabIndex={-1}>Калькулятор стоимости</h2>
          <p>Укажите размеры и комплектацию, чтобы увидеть предварительную смету.</p>
        </div>
        <Calculator />
      </section>

      <section className="container section process-section" aria-labelledby="process">
        <h2 id="process" tabIndex={-1}>От замера до монтажа</h2>
        <ol className="steps">
          {steps.map(({ title, description }, index) => (
            <li key={title}>
              <span className="step-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              <h3>{title}</h3>
              <p>{description}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="contact-section" aria-labelledby="contact">
        <div className="container contact-inner">
          <div>
            <h2 id="contact" tabIndex={-1}>Обсудить проект мебели</h2>
            <p>Попробуйте оформить демо-заявку. Разработку такого сайта можно обсудить с автором проекта.</p>
          </div>
          <div className="contact-actions">
            <Link className="button button-light" to="/contacts">Оставить заявку <Icon name="arrow" /></Link>
            <a className="button button-outline-light" href="https://t.me/Moryganov" target="_blank" rel="noopener noreferrer">
              Написать разработчику <Icon name="external" />
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
