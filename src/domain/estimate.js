export const furnitureTypes = {
  built: { name: 'Встроенный шкаф', detail: 'В нишу от пола до потолка', rate: 1, extraDays: 0 },
  cabinet: { name: 'Корпусный шкаф', detail: 'Отдельно стоящий корпус', rate: 0.92, extraDays: 0 },
  walk: { name: 'Гардеробная система', detail: 'Открытые модули для одежды', rate: 1.13, extraDays: 2 },
  media: { name: 'Стеллаж / ТВ-зона', detail: 'Полки и ниша для техники', rate: 0.86, extraDays: 0 },
};

export const facades = {
  cashmere: { name: 'Кашемир серый Egger', color: '#b7ac9a', perMeter: 48000, rate: 34000, extraDays: 0,
    tip: 'Протирайте мягкой влажной салфеткой и вытирайте насухо.' },
  oak: { name: 'Дуб Галифакс натуральный', color: '#bd8d60', perMeter: 52500, rate: 38500, extraDays: 0,
    tip: 'Протирайте мягкой тканью вдоль рисунка дерева.' },
  enamel: { name: 'МДФ эмаль с фрезеровкой', color: '#e8dccc', perMeter: 64000, rate: 46500, extraDays: 4,
    tip: 'Используйте мягкую салфетку без абразивов.' },
  glass: { name: 'Графитовое стекло в алюминиевом профиле', color: '#434c49', perMeter: 75500, rate: 52000, extraDays: 6,
    tip: 'Протирайте стекло микрофиброй со средством для стёкол.' },
};

export const interiors = {
  basic: { name: 'Базовое', detail: 'Полки и штанга с плечиками', media: 'Открытые полки', surcharge: 0, rate: 10500, extraDays: 0 },
  comfort: { name: 'Комфорт', detail: 'Ящики с доводчиками и брючница', media: 'Ящики с доводчиками и полки', surcharge: 8500, rate: 16500, extraDays: 2 },
  premium: { name: 'Премиум', detail: 'Пантограф, ящики и LED-подсветка', media: 'Ящики, полки и LED-подсветка', surcharge: 17500, rate: 21500, extraDays: 4 },
};

export const additionalOptions = {
  shelves: 'Дополнительные полки',
  measurement: 'Замер помещения',
};

export const dimensionRules = {
  width: { name: 'Ширина', min: 1000, max: 5000 },
  height: { name: 'Высота', min: 2200, max: 3200 },
};
export const depths = [450, 600];

export const defaultConfiguration = { type: 'built', facade: 'cashmere', interior: 'basic' };
export const defaultDimensions = { width: 3200, height: 2600, depth: 600 };

export function isConfiguration(value) {
  return Boolean(value && [value.type, value.facade, value.interior].every((code) => typeof code === 'string') &&
    Object.hasOwn(furnitureTypes, value.type) && Object.hasOwn(facades, value.facade) &&
    Object.hasOwn(interiors, value.interior));
}

export function validDimension(key, value) {
  if (!Number.isInteger(value)) return false;
  if (key === 'depth') return depths.includes(value);
  const { min, max } = dimensionRules[key];
  return value >= min && value <= max;
}

// Keep the arithmetic order and rounding of the original calculator.
const roundLine = (amount) => Math.round(amount / 500) * 500;

export function calculateEstimate(input) {
  if (!isConfiguration(input) || !input.dimensions || !Array.isArray(input.options) ||
      input.options.some((option) => typeof option !== 'string' || !Object.hasOwn(additionalOptions, option))) {
    return null;
  }
  const { width, height, depth } = input.dimensions;
  if (!validDimension('width', width) || !validDimension('height', height) || !validDimension('depth', depth)) return null;

  const type = furnitureTypes[input.type];
  const facade = facades[input.facade];
  const interior = interiors[input.interior];
  const widthMeters = width / 1000;
  const heightMeters = height / 1000;
  const lines = [
    { code: 'materials', name: 'Материалы и раскрой',
      amount: roundLine(widthMeters * (heightMeters / 2.6) * (depth === 450 ? 0.91 : 1) * facade.rate * type.rate) },
    { code: 'interior', name: 'Фурнитура и наполнение', amount: roundLine(widthMeters * interior.rate * type.rate) },
    { code: 'installation', name: 'Доставка и монтаж', amount: roundLine(8500 + widthMeters * 5300) },
  ];

  return {
    pricingVersion: 'legacy-v1',
    lines,
    total: lines.reduce((total, { amount }) => total + amount, 0),
    workingDays: 12 + facade.extraDays + interior.extraDays + (width > 3500 ? 2 : 0) + type.extraDays,
  };
}
