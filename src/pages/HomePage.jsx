import heroImage from '../../assets/share-preview.webp';
import wardrobeSection from '../../assets/wardrobe-cutaway.svg?no-inline';
import { formatRubles } from '../domain/format';
import HomeLink from '../ui/HomeLink';
import Icon from '../ui/Icon';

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
  const featuredProducts = products.filter(({ id }) => featuredIds.includes(id));

  return (
    <>
      <section className="container hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow hero-label">Корпусная мебель на заказ</p>
          <h1 id="hero-title">Мебель по <br />мерке дома</h1>
          <p className="hero-intro">
            Встроенные шкафы, гардеробные и системы хранения, спроектированные под ваше пространство.
          </p>
          <HomeLink className="button" section="products">Смотреть изделия <Icon name="arrow" /></HomeLink>
          <p className="hero-note">Демонстрационный сайт мебельной мастерской</p>
        </div>
        <figure className="hero-figure">
          <img src={heroImage} alt="Шкаф с рифлёными деревянными фасадами во всю стену спальни"
            width="900" height="600" fetchPriority="high" />
          <figcaption><span>Встроенный шкаф в спальню</span><span>Пример комплектации</span></figcaption>
        </figure>
      </section>

      <section className="container category-section" aria-labelledby="categories">
        <h2 className="eyebrow" id="categories" tabIndex={-1}>Категории мебели</h2>
        <ul className="categories">
          {categories.map((category) => (
            <li key={category.id}>
              <HomeLink className="category-link" section={category.slug}>
                <span className="category-icon"><Icon name={categoryIcons[category.id]} /></span>
                <span>{category.name}</span>
                <Icon name="arrow" />
              </HomeLink>
            </li>
          ))}
        </ul>
      </section>

      <section className="container section product-section" aria-labelledby="products">
        <div className="section-heading">
          <h2 id="products" tabIndex={-1}>Изделия в интерьере</h2>
          <p>Примеры компоновки, материалов и стоимости для трёх типов мебели.</p>
        </div>
        <div className="product-grid">
          {featuredProducts.map((product) => {
            const category = categories.find(({ id }) => id === product.categoryId);
            const image = product.images[0];
            return (
              <article className="product-card" id={category.slug} key={product.id} tabIndex={-1}>
                <img src={image.src} alt={image.alt} width={image.width} height={image.height}
                  loading="lazy" decoding="async" />
                <div className="product-details">
                  <h3>{product.name}</h3>
                  <p>{product.description}</p>
                  <span className="product-price">от {formatRubles(product.priceFrom)}</span>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="design-section" aria-labelledby="design">
        <div className="container design-inner">
          <div className="design-copy">
            <p className="eyebrow">Индивидуальное проектирование</p>
            <h2 id="design" tabIndex={-1}>Снаружи и внутри —<br className="design-break" /> под вашу задачу</h2>
            <p>Одна и та же ниша может стать шкафом для одежды, местом для бытовых вещей или системой хранения для всей семьи.</p>
            <dl className="design-options">
              <div><dt>Габариты</dt><dd>Ширина, высота и глубина под размеры помещения.</dd></div>
              <div><dt>Фасады</dt><dd>Древесные декоры, эмаль или тонированное стекло.</dd></div>
              <div><dt>Наполнение</dt><dd>Полки, штанги, ящики и подсветка.</dd></div>
            </dl>
            <p className="design-note">В конфигураторе можно будет примерить сочетания на схеме.</p>
          </div>
          <figure className="design-drawing">
            <img src={wardrobeSection} width="302" height="287"
              alt="Разрез шкафа: деревянный фасад, штанга, полки и выдвижные ящики" loading="lazy" decoding="async" />
            <figcaption>Схема наполнения шкафа</figcaption>
          </figure>
        </div>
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
            <h2 id="contact" tabIndex={-1}>Нужен сайт для вашей мастерской?</h2>
            <p>Этот проект демонстрирует подход к сайтам для мебельного бизнеса. Разработку можно обсудить с автором.</p>
          </div>
          <a className="button button-light" href="https://t.me/Moryganov" target="_blank" rel="noopener noreferrer">
            Написать разработчику <Icon name="external" />
          </a>
        </div>
      </section>
    </>
  );
}
