import cabinetBedroom from '../../assets/project-1.webp';
import cabinetHallway from '../../assets/project-2.webp';
import glassWardrobe from '../../assets/project-3.webp';
import openWardrobe from '../../assets/project-4.webp';
import mediaWall from '../../assets/project-5.webp';
import libraryShelves from '../../assets/project-6.webp';

/** @type {import('./catalog-contract').Category[]} */
const categories = [
  { id: 'category-built', slug: 'vstroennye-shkafy', name: 'Встроенные шкафы' },
  { id: 'category-walk', slug: 'garderobnye', name: 'Гардеробные' },
  { id: 'category-media', slug: 'stellazhi-i-tv-zony', name: 'Стеллажи и ТВ-зоны' },
];

function cover(id, src, alt) {
  return [{ id, src, alt, width: 510, height: 510 }];
}

/** @type {import('./catalog-contract').Product[]} */
const products = [
  {
    id: 'product-01',
    slug: 'vstroennyy-shkaf-v-spalnyu',
    createdAt: '2026-01-01T00:00:00Z',
    categoryId: 'category-built',
    name: 'Встроенный шкаф в спальню',
    description: 'Шкаф во всю стену с рифлёными фасадами и скрытым боковым добором.',
    visible: true,
    priceFrom: 168000,
    dimensions: { width: 3200, height: 2700, depth: 600 },
    materialCodes: ['ldsp'],
    estimatePreset: { type: 'built' },
    specifications: [
      { name: 'Фасад', value: 'ЛДСП Egger, рифлёный профиль' },
      { name: 'Фурнитура', value: 'Blum, петли с доводчиками' },
      { name: 'Наполнение', value: 'Выдвижные ящики, штанги и полки' },
    ],
    images: cover('image-01', cabinetBedroom, 'Встроенный шкаф с деревянными рифлёными фасадами в спальне'),
  },
  {
    id: 'product-02',
    slug: 'shkaf-v-prihozhuyu',
    createdAt: '2026-01-02T00:00:00Z',
    categoryId: 'category-built',
    name: 'Шкаф в прихожую',
    description: 'Светлый шкаф с антресолью, двумя уровнями хранения и съёмными полками для обуви.',
    visible: true,
    priceFrom: 139000,
    dimensions: { width: 2400, height: 2650, depth: 600 },
    materialCodes: ['mdf'],
    estimatePreset: { type: 'built', facade: 'enamel', facadeAnalogue: true },
    specifications: [
      { name: 'Фасад', value: 'МДФ, эмаль' },
      { name: 'Фурнитура', value: 'Hettich, петли с доводчиками' },
      { name: 'Наполнение', value: 'Два уровня хранения, антресоль, обувные полки' },
    ],
    images: cover('image-02', cabinetHallway, 'Светлый встроенный шкаф с рамочными фасадами'),
  },
  {
    id: 'product-03',
    slug: 'garderobnaya-so-steklom',
    createdAt: '2026-01-03T00:00:00Z',
    categoryId: 'category-walk',
    name: 'Гардеробная со стеклом',
    description: 'Гардеробная с тонированными дверями, выкатными корзинами и тёплой подсветкой.',
    visible: true,
    priceFrom: 254000,
    dimensions: { width: 3800, height: 2800, depth: 600 },
    materialCodes: ['glass'],
    estimatePreset: { type: 'walk', facade: 'glass', facadeAnalogue: true },
    specifications: [
      { name: 'Фасад', value: 'Тонированное стекло в алюминиевом профиле' },
      { name: 'Фурнитура', value: 'Blum, направляющие с доводчиками' },
      { name: 'Наполнение', value: 'Выкатные корзины, штанги и LED-подсветка' },
    ],
    images: cover('image-03', glassWardrobe, 'Гардеробная с тёмными стеклянными дверями и подсветкой'),
  },
  {
    id: 'product-04',
    slug: 'otkrytaya-garderobnaya',
    createdAt: '2026-01-04T00:00:00Z',
    categoryId: 'category-walk',
    name: 'Открытая гардеробная',
    description: 'Открытые модули с отдельными секциями для длинной и короткой одежды.',
    visible: true,
    priceFrom: 142000,
    dimensions: { width: 3000, height: 2600, depth: 600 },
    materialCodes: ['ldsp'],
    estimatePreset: { type: 'walk', facade: 'oak' },
    specifications: [
      { name: 'Отделка', value: 'ЛДСП Egger, дуб Галифакс' },
      { name: 'Фурнитура', value: 'Hettich, направляющие полного выдвижения' },
      { name: 'Наполнение', value: 'Штанги на двух уровнях, ящики и переставные полки' },
    ],
    images: cover('image-04', openWardrobe, 'Открытая деревянная гардеробная с полками и ящиками'),
  },
  {
    id: 'product-05',
    slug: 'tv-zona-so-stellazhom',
    createdAt: '2026-01-05T00:00:00Z',
    categoryId: 'category-media',
    name: 'ТВ-зона со стеллажом',
    description: 'Стеллаж с нишей для экрана, подсветкой полок и скрытым местом для проводов.',
    visible: true,
    priceFrom: 178000,
    dimensions: { width: 3600, height: 2650, depth: 450 },
    materialCodes: ['ldsp', 'mdf'],
    estimatePreset: { type: 'media' },
    specifications: [
      { name: 'Фасад', value: 'ЛДСП Egger и МДФ в эмали' },
      { name: 'Фурнитура', value: 'Blum, петли с плавным закрыванием' },
      { name: 'Наполнение', value: 'Полки для техники, кабель-канал и подсветка ниш' },
    ],
    images: cover('image-05', mediaWall, 'ТВ-зона с открытыми деревянными полками и светлой тумбой'),
  },
  {
    id: 'product-06',
    slug: 'stellazh-dlya-biblioteki',
    createdAt: '2026-01-06T00:00:00Z',
    categoryId: 'category-media',
    name: 'Стеллаж для библиотеки',
    description: 'Библиотека с усиленными открытыми полками и закрытыми секциями внизу.',
    visible: true,
    priceFrom: 137000,
    dimensions: { width: 2800, height: 2750, depth: 450 },
    materialCodes: ['mdf'],
    estimatePreset: { type: 'media', facade: 'enamel', facadeAnalogue: true },
    specifications: [
      { name: 'Фасад', value: 'МДФ, эмаль' },
      { name: 'Фурнитура', value: 'Hettich, скрытые полкодержатели и петли' },
      { name: 'Наполнение', value: 'Усиленные книжные полки и закрытые секции' },
    ],
    images: cover('image-06', libraryShelves, 'Светлый библиотечный стеллаж с открытыми полками и дверцами внизу'),
  },
];

/** @type {import('./catalog-contract').CatalogReader} */
export const seedCatalog = {
  async listCategories() {
    return structuredClone(categories);
  },
  async listProducts() {
    return structuredClone(products.filter((product) => product.visible));
  },
};
