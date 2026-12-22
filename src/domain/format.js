const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});

export function formatRubles(amount) {
  return rubles.format(amount);
}

const productPlural = new Intl.PluralRules('ru');
const productNouns = { one: 'изделие', few: 'изделия', many: 'изделий', other: 'изделия' };

export function formatProductCount(count) {
  return `${count} ${productNouns[productPlural.select(count)]}`;
}
