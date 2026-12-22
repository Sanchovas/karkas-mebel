'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const rubles = new Intl.NumberFormat('ru-RU');
const decimal = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const plurals = new Intl.PluralRules('ru-RU');
const mobileLayout = matchMedia('(width < 768px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const money = value => rubles.format(value) + ' ₽';
const sum = values => values.reduce((total, value) => total + value, 0);
const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const rows = entries => entries.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');

const menu = $('.menu-button');
const navigation = $('#navigation');
function setMenu(open) {
  navigation.classList.toggle('is-open', open);
  menu.setAttribute('aria-expanded', open);
  menu.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
}
menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') === 'false'));
navigation.addEventListener('click', event => {
  if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menu.focus();
  }
});
mobileLayout.addEventListener('change', () => setMenu(false));

const projects = [
  { type: 'built', location: 'ЖК «Остров»', name: 'Встроенный шкаф в спальню', size: '3200 × 2700 × 600 мм',
    facade: 'ЛДСП Egger, рифлёный профиль', hardware: 'Blum', days: 12,
    fittings: 'Петли с доводчиками и направляющие полного выдвижения',
    interior: 'Выдвижные ящики, штанги и полки для сложенной одежды',
    solves: ['Подогнали корпус к нише со скрытым боковым добором без видимых зазоров.',
      'Разместили ящики так, чтобы они открывались на всю глубину при открытых дверях.',
      'Согласовали шаг рифления на фасадах, чтобы рисунок не сбивался на стыках.'],
    costs: { body: 52000, facade: 62000, hardware: 21000, interior: 14000, installation: 19000 } },
  { type: 'built', location: 'ЖК «Символ»', name: 'Шкаф в прихожую', size: '2400 × 2650 × 600 мм',
    facade: 'МДФ эмаль', hardware: 'Hettich', days: 16,
    fittings: 'Петли с доводчиками и регулируемые опоры',
    interior: 'Два уровня хранения, съёмные обувные полки и антресоль',
    solves: ['Выставили корпус по уровню на регулируемых опорах и закрыли перепад пола цоколем.',
      'Ограничили угол открывания крайней двери, чтобы она не задевала входную дверь.',
      'Сделали нижние обувные полки съёмными для уборки и сушки.'],
    costs: { body: 41000, facade: 52000, hardware: 18000, interior: 11000, installation: 17000 } },
  { type: 'walk', location: 'ЖК «Вест Гарден»', name: 'Гардеробная со стеклом', size: '3800 × 2800 × 600 мм',
    facade: 'Тонированное стекло', hardware: 'Blum, LED', days: 21,
    fittings: 'Петли для рамочных дверей и направляющие с доводчиками',
    interior: 'Выкатные корзины, штанги и тёплая LED-подсветка',
    solves: ['Установили тонированное стекло в жёсткие алюминиевые рамки с регулировкой зазоров.',
      'Спрятали проводку подсветки в стойки, а блок питания оставили доступным для замены.',
      'Подключили датчики, чтобы подсветка включалась при открывании секции.'],
    costs: { body: 70000, facade: 97000, hardware: 34000, interior: 27000, installation: 26000 } },
  { type: 'walk', location: 'ЖК «Зиларт»', name: 'Открытая гардеробная', size: '3000 × 2600 × 600 мм',
    facade: 'ЛДСП Egger, дуб Галифакс', hardware: 'Hettich', days: 14,
    facadeNote: 'Лицевые панели ящиков и боковины в декоре «Дуб Галифакс»',
    fittings: 'Направляющие полного выдвижения и держатели штанг',
    interior: 'Штанги на двух уровнях, выдвижные ящики и переставные полки',
    solves: ['Разделили секции для длинной и короткой одежды, чтобы использовать высоту до потолка.',
      'Предусмотрели два ряда отверстий в стойках для перестановки полок.',
      'Закрепили открытые модули к стене, чтобы они сохраняли жёсткость при выдвижении ящиков.'],
    costs: { body: 56000, facade: 25000, hardware: 22000, interior: 20000, installation: 19000 } },
  { type: 'media', location: 'ЖК «Сердце столицы»', name: 'ТВ-зона со стеллажом', size: '3600 × 2650 × 450 мм',
    facade: 'ЛДСП Egger, МДФ эмаль', hardware: 'Blum, LED', days: 18,
    fittings: 'Петли с плавным закрыванием и скрытые крепления',
    interior: 'Полки для техники, кабель-канал и подсветка ниш',
    solves: ['Провели питание и сигнальные кабели за съёмной панелью с доступом к розеткам.',
      'Оставили вентиляционные зазоры в закрытой нише для медиаприставки.',
      'Утопили LED-профиль в полки, чтобы светодиоды не отражались в экране.'],
    costs: { body: 63000, facade: 59000, hardware: 20000, interior: 16000, installation: 20000 } },
  { type: 'media', location: 'ЖК «Рассказово»', name: 'Стеллаж для библиотеки', size: '2800 × 2750 × 450 мм',
    facade: 'МДФ эмаль', hardware: 'Hettich', days: 15,
    fittings: 'Скрытые полкодержатели и петли нижних секций',
    interior: 'Усиленные книжные полки и закрытые нижние секции',
    solves: ['Сократили пролёты между стойками, чтобы полки под книгами не прогибались.',
      'Подобрали высоту ячеек под альбомы и стандартные книжные форматы.',
      'Закрепили высокий корпус к стене и подогнали вырезы боковин под плинтус.'],
    costs: { body: 46000, facade: 48000, hardware: 13000, interior: 10000, installation: 16000 } }
];
const projectCategories = { built: 'Встроенный шкаф', walk: 'Гардеробная', media: 'Стеллаж / ТВ-зона' };
const projectTotal = project => money(sum(Object.values(project.costs)));
const projectGrid = $('#project-grid');
const projectDialog = $('#project-dialog');
let activeProject;

projectGrid.innerHTML = projects.map((project, index) => `
  <article class="project-card" data-type="${project.type}">
    <div class="project-photo">
      <img src="../assets/project-${index + 1}.webp" alt="${project.name}" loading="lazy" decoding="async">
      <span class="photo-location">${icon('pin')} ${project.location}</span>
    </div>
    <div class="project-content">
      <h3>${project.name}</h3>
      <dl>${rows([['Ш × В × Г', project.size], ['Фасады', project.facade], ['Фурнитура', project.hardware], ['Срок', project.days + ' раб. дней']])}</dl>
      <div class="project-end">
        <strong>${projectTotal(project)}</strong>
        <button type="button" class="button button-light" data-project="${index}" aria-haspopup="dialog" aria-controls="project-dialog" aria-label="Смотреть смету: ${project.name}">Смотреть смету ${icon('arrow')}</button>
      </div>
    </div>
  </article>
`).join('');

const filterButtons = $$('.filters button');
const projectCards = $$('.project-card');
const moreProjects = $('.projects-more');
const mobileProjectLimit = 2;
let projectFilter = 'all';
let projectsExpanded = false;

function updateProjects(announce = false) {
  const matching = projectCards.filter(card => projectFilter === 'all' || card.dataset.type === projectFilter);
  const limit = mobileLayout.matches && projectFilter === 'all' && !projectsExpanded ? mobileProjectLimit : matching.length;
  const visible = matching.slice(0, limit);
  projectCards.forEach(card => { card.hidden = !visible.includes(card); });

  const remaining = matching.length - visible.length;
  moreProjects.hidden = remaining === 0;
  if (remaining > 0) {
    const word = { one: 'проект', few: 'проекта', many: 'проектов' }[plurals.select(remaining)];
    $('span', moreProjects).textContent = `Показать ещё ${remaining} ${word}`;
  }
  if (announce) $('#filter-status').textContent = 'Показано проектов: ' + visible.length;
}

$('.filters').addEventListener('click', event => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  projectFilter = button.dataset.filter;
  filterButtons.forEach(item => item.setAttribute('aria-pressed', item === button));
  updateProjects(true);
});
moreProjects.addEventListener('click', () => {
  const revealed = projectCards.filter(card => card.hidden);
  projectsExpanded = true;
  updateProjects(true);
  for (const card of revealed) {
    card.classList.remove('reveal-pending');
    if (!reducedMotion.matches) {
      card.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
        { duration: 280, easing: 'ease-out' });
    }
  }
  revealed[0]?.querySelector('button').focus({ preventScroll: true });
});
mobileLayout.addEventListener('change', () => updateProjects());
updateProjects();

projectGrid.addEventListener('click', event => {
  const button = event.target.closest('button[data-project]');
  if (!button) return;
  const index = Number(button.dataset.project);
  const project = projects[index];
  activeProject = project;
  const image = $('#dialog-image');
  image.src = `../assets/project-${index + 1}.webp`;
  image.alt = project.name;
  $('#dialog-category').textContent = projectCategories[project.type];
  $('#dialog-reference').textContent = `Проект № ${String(index + 1).padStart(2, '0')} · ${project.location}`;
  $('#dialog-title').textContent = project.name;

  const specs = [
    ['fit', 'Размеры (Ш × В × Г)', project.size],
    ['clock', 'Срок изготовления', project.days + ' раб. дней'],
    ['pin', 'Локация', project.location]
  ];
  const materialCards = [
    ['cube', 'Корпус и фасады', project.facade.startsWith('ЛДСП Egger') ? project.facade : `ЛДСП Egger · ${project.facade}`],
    ['wrench', 'Фурнитура', `${project.hardware.split(',')[0]} · ${project.fittings.toLowerCase()}`],
    ['shelves', 'Внутреннее наполнение', project.interior]
  ];
  for (const [selector, entries] of [['#dialog-specs', specs], ['#dialog-materials', materialCards]]) {
    $(selector).innerHTML = entries.map(([symbol, label, value]) => `
      <div>${icon(symbol)}<div><dt>${label}</dt><dd>${value}</dd></div></div>
    `).join('');
  }
  $('#dialog-solves').innerHTML = project.solves.map(item => `<li>${item}</li>`).join('');

  const quote = [
    ['body', 'Корпус ЛДСП Egger', 'Раскрой деталей, кромление и присадка'],
    ['facade', 'Фасады', project.facadeNote ?? project.facade],
    ['hardware', 'Фурнитура', project.fittings],
    ['interior', 'Внутреннее наполнение', project.interior],
    ['installation', 'Доставка и монтаж за 1 день', 'Подъём, сборка и регулировка']
  ];
  $('#dialog-count').textContent = quote.length + ' позиций';
  $('#dialog-lines').innerHTML = rows(quote.map(([key, label, detail]) =>
    [`${label}<small>${detail}</small>`, money(project.costs[key])]));
  $('#dialog-total').textContent = projectTotal(project);
  button.focus({ preventScroll: true });
  projectDialog.showModal();
  projectDialog.scrollTop = 0;
});
$('#project-request').addEventListener('click', () => {
  const { name, size } = activeProject;
  measure.elements.comment.value = `Интересует проект: ${name} (${size}, ~${projectTotal(activeProject)})`;
  $('.form-status', measure).hidden = true;
  projectDialog.close();
  measure.closest('.measure').classList.remove('reveal-pending');
  measure.focus({ preventScroll: true });
  measure.scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth' });
});

const materials = [
  { name: 'Кашемир серый Egger', texture: 'cashmere', cost: 48000, rate: 34000, extraDays: 0, rating: 9,
    tip: 'Протирайте мягкой влажной салфеткой и вытирайте насухо. Серый кашемир сочетается с натуральным дубом и молочно-белыми стенами.' },
  { name: 'Дуб Галифакс натуральный', texture: 'oak', cost: 52500, rate: 38500, extraDays: 0, rating: 9,
    tip: 'Протирайте вдоль рисунка дерева мягкой тканью. Тёплый дуб хорошо сочетается с графитовыми деталями.' },
  { name: 'МДФ эмаль с фрезеровкой', texture: 'enamel', cost: 64000, rate: 46500, extraDays: 4, rating: 8,
    tip: 'Используйте мягкую салфетку без абразивов. Светлая эмаль сочетается с песочными оттенками и матовой фурнитурой.' },
  { name: 'Графитовое стекло в алюминиевом профиле', texture: 'glass', cost: 75500, rate: 52000, extraDays: 6, rating: 8,
    tip: 'Протирайте стекло микрофиброй со средством для стёкол. Графит хорошо выглядит рядом со светлым деревом и тёплой подсветкой.' }
];

const interiors = [
  { name: 'Базовое', detail: 'Полки и штанга с плечиками', icon: 'shelves', calculatorIcon: 'hanger', preview: 'basic', cost: 0, rate: 10500, extraDays: 0 },
  { name: 'Комфорт', detail: 'Ящики с доводчиками и брючница', icon: 'drawers', calculatorIcon: 'organizer', preview: 'comfort', cost: 8500, rate: 16500, extraDays: 2 },
  { name: 'Премиум', detail: 'Пантограф и тёплая LED-подсветка', icon: 'light', calculatorIcon: 'led', preview: 'premium', cost: 17500, rate: 21500, extraDays: 4 }
];

const materialChoices = name => materials.map((material, index) => `
  <label class="swatch">
    <input type="radio" name="${name}" value="${index}" ${index === 0 ? 'checked' : ''}>
    <span class="sample ${material.texture}" aria-hidden="true"></span>
    <span>${material.name}</span>
  </label>
`).join('');

const interiorChoices = (name, iconKey) => interiors.map((interior, index) => `
  <label class="choice filling-choice">
    <input type="radio" name="${name}" value="${index}" ${index === 0 ? 'checked' : ''}>
    ${icon(interior[iconKey])}
    <span><strong>${interior.name}</strong><small>${interior.detail}</small></span>
  </label>
`).join('');

$('#material-options').innerHTML = materialChoices('material');
$('#interior-options').innerHTML = interiorChoices('interior', 'icon');
$('#calculator-facades').innerHTML = materialChoices('facade');
$('#calculator-fillings').innerHTML = interiorChoices('filling', 'calculatorIcon');

function updateMaterials() {
  const material = materials[Number($('input[name="material"]:checked').value)];
  const interior = interiors[Number($('input[name="interior"]:checked').value)];
  const scene = $('#material-scene');
  scene.dataset.facade = material.texture;
  scene.dataset.interior = interior.preview;
  $('#wardrobe-title').textContent = `Шкаф в разрезе. ${material.name}. ${interior.name}: ${interior.detail}.`;
  $('#material-name').textContent = material.name;
  $('#material-price').textContent = 'от ' + money(material.cost + interior.cost) + '/м.п.';
  $('#durability').textContent = material.rating + ' / 10';
  $('#durability-bar').style.width = material.rating * 10 + '%';
  $('#material-tip').textContent = material.tip;
}
$('.material-controls').addEventListener('change', updateMaterials);
updateMaterials();

const calculator = $('#calculator-form');
const measure = $('#measure-form');
const contactTemplate = $('#contact-template');
const steps = $$('.calculator-step', calculator);
const indicators = $$('.progress button', calculator);
const back = $('#back');
const next = $('#next');
const send = $('#send-estimate');
const calculatorSection = $('#calculator');
const estimateDialog = $('#estimate-dialog');
let step = 0;

calculatorSection.addEventListener('click', event => {
  if (!event.target.closest('.estimate-details')) return;
  estimateDialog.showModal();
  estimateDialog.scrollTop = 0;
});

for (const dialog of [projectDialog, estimateDialog, $('#privacy-dialog')]) {
  const isBackdrop = event => {
    if (event.target !== dialog) return false;
    const bounds = dialog.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom;
  };
  let pressedBackdrop = false;
  dialog.addEventListener('pointerdown', event => { pressedBackdrop = isBackdrop(event); });
  dialog.addEventListener('click', event => {
    if (pressedBackdrop && isBackdrop(event)) dialog.close();
    pressedBackdrop = false;
  });
}

function showStep(index) {
  step = index;
  steps.forEach((section, position) => {
    const current = position === index;
    section.hidden = !current;
    $$('input, select', section).forEach(field => { field.disabled = !current && position === 3; });
    if (current) indicators[position].setAttribute('aria-current', 'step');
    else indicators[position].removeAttribute('aria-current');
  });
  back.hidden = index === 0;
  next.hidden = index === steps.length - 1;
  send.hidden = !next.hidden;
  $('[data-consent]', calculator).hidden = send.hidden;
  $('.form-status', calculator).hidden = true;
}

const productRates = [1, .92, 1.13, .86];
const productNames = $$('.product-choice strong', calculator).map(title => title.textContent);

function updateEstimate() {
  const selected = name => Number(calculator.elements.namedItem(name).value);
  const product = selected('product');
  const width = selected('width');
  const height = selected('height');
  const depth = selected('depth');
  const facade = materials[selected('facade')];
  const filling = interiors[selected('filling')];
  const round = value => Math.round(value / 500) * 500;
  const materialPrice = round(width * (height / 2.6) * (depth === 45 ? .91 : 1) * facade.rate * productRates[product]);
  const hardwarePrice = round(width * filling.rate * productRates[product]);
  const installationPrice = round(8500 + width * 5300);
  const days = 12 + facade.extraDays + filling.extraDays + (width > 3.5 ? 2 : 0) + (product === 2 ? 2 : 0);

  $('#width-value').textContent = decimal.format(width) + ' м';
  $('#height-value').textContent = decimal.format(height) + ' м';
  $('#depth-value').textContent = depth + ' см';
  $$('input[type="range"]', calculator).forEach(range => {
    const position = (range.valueAsNumber - Number(range.min)) / (Number(range.max) - Number(range.min));
    range.style.setProperty('--position', position * 100 + '%');
  });
  const productName = productNames[product];
  const dimensions = [decimal.format(width) + ' м', decimal.format(height) + ' м', depth + ' см'].join(' × ');
  const configuration = `${facade.name} · ${filling.name.toLowerCase()} наполнение`;
  const total = 'от ' + money(materialPrice + hardwarePrice + installationPrice);
  const estimateLines = rows([
    ['Материалы и раскрой', money(materialPrice)],
    ['Фурнитура и наполнение', money(hardwarePrice)],
    ['Доставка и монтаж', money(installationPrice)]
  ]);
  $('#estimate-title').textContent = productName;
  $('#estimate-dimensions').textContent = dimensions;
  $('#estimate-total').textContent = total;
  $('#estimate-lines').innerHTML = estimateLines;
  $('#estimate-time').textContent = 'от ' + days;
  $('#summary-product').textContent = productName;
  $('#summary-dimensions').textContent = dimensions;
  $('#summary-materials').textContent = configuration;
  $('#summary-total').textContent = total;
  $('#summary-time').textContent = `от ${days} раб. дней`;
  $('#estimate-dialog-config').textContent = `${productName} · ${dimensions} · ${configuration}`;
  $('#estimate-dialog-lines').innerHTML = estimateLines;
  $('#estimate-dialog-total').textContent = total;
  drawDimensions(product, width, height, depth);
}

function drawDimensions(product, width, height, depth) {
  const drawing = $('#dimension-drawing');
  const w = width * 35;
  const h = height * 35;
  const d = depth * .45;
  const rise = d * .55;
  const center = 130;
  const floor = 145;
  const x = center - w / 2;
  const y = floor - h;
  const right = x + w;
  const heightLine = x - 12;
  const widthLine = 164;
  const sections = Math.max(2, Math.ceil(width / .8));
  const sectionWidth = w / sections;
  const open = product >= 2;
  const dividers = Array.from({ length: sections }, (_, index) => {
    const left = x + index * sectionWidth;
    const partition = index ? `M${left} ${y}v${h}` : '';
    if (!open) return partition + `M${left + sectionWidth - 5} ${y + h * .48}v7`;
    if (product === 2 && index % 2 === 0) {
      return partition + `M${left + 3} ${y + h * .23}h${sectionWidth - 6}`;
    }
    return partition + `M${left} ${y + h * .33}h${sectionWidth}m-${sectionWidth} ${h * .33}h${sectionWidth}`;
  }).join(' ');
  const sectionWord = sections <= 4 ? 'секции' : 'секций';
  const installation = [
    `<path d="M${x - 4} ${floor}V${y - 5}h${w + 8}v${h + 5}" stroke-dasharray="2 2" fill="none" opacity=".55"/>`,
    `<path d="M${x + 5} ${floor}v5m${w - 10} -5v5"/>`,
    '',
    `<rect x="${x}" y="${floor - h * .18}" width="${w}" height="${h * .18}" fill="#d2dfd5"/>`
  ][product];
  drawing.setAttribute('aria-label', `${productNames[product]} — ${sections} ${sectionWord}. Ширина ${width} м, высота ${height} м, глубина ${depth} см`);
  drawing.innerHTML = `
    <defs><marker id="dimension-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1l6 3-6 3" fill="none" stroke="#607568" stroke-width="1.2"/></marker></defs>
    <g stroke="#2f5243" stroke-width="1.25">
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${open ? '#f8faf8' : '#e0ebe2'}"/>
      <path d="M${x},${y} l${d},-${rise} h${w} l-${d},${rise}Z" fill="#f3f6f3"/>
      <path d="M${right},${y} l${d},-${rise} v${h} l-${d},${rise}Z" fill="#cbdacf"/>
      <path d="${dividers}" fill="none"/>
      ${installation}
    </g>
    <g stroke="#607568" stroke-width="1" fill="none">
      <path d="M${x},${floor + 4}V${widthLine + 4} M${right},${floor + 4}V${widthLine + 4} M${x - 3},${y}H${heightLine - 4} M${x - 3},${floor}H${heightLine - 4}"/>
      <g marker-start="url(#dimension-arrow)" marker-end="url(#dimension-arrow)">
        <path d="M${x},${widthLine}H${right}"/>
        <path d="M${heightLine},${y}V${floor}"/>
        <path d="M${right + 8},${floor + 7}l${d},-${rise}"/>
      </g>
    </g>
    <g fill="#2f5243" font-size="11" font-weight="800" text-anchor="middle">
      <text x="${center}" y="180">Ш ${decimal.format(width)} м</text>
      <text transform="translate(${heightLine - 7} ${y + h / 2}) rotate(-90)">В ${decimal.format(height)} м</text>
      <text x="${right + d / 2 + 13}" y="168">Г ${depth} см</text>
    </g>`;
}

function phoneDigits(raw) {
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+7') || (digits.length >= 11 && /^[78]/.test(digits))) {
    digits = digits.slice(1);
  }
  return digits.slice(0, 10);
}

function maskPhone(digits) {
  if (!digits) return '';
  const area = digits.slice(0, 3);
  const exchange = digits.slice(3, 6);
  const firstPair = digits.slice(6, 8);
  const lastPair = digits.slice(8, 10);
  return '+7 (' + area + (exchange ? ') ' + exchange : '') +
    (firstPair ? '-' + firstPair : '') + (lastPair ? '-' + lastPair : '');
}

for (const form of [calculator, measure]) {
  $('[data-contact-fields]', form).append(contactTemplate.content.cloneNode(true));
  const phone = $('[name="phone"]', form);
  const status = $('.form-status', form);
  $('.privacy-button', form).addEventListener('click', () => $('#privacy-dialog').showModal());
  form.addEventListener('change', event => {
    if (event.target.name !== 'channel') return;
    $('[data-contact-note]', form).textContent = event.target.value === 'По телефону'
      ? 'Перезвоним по указанному номеру.'
      : 'Напишем в мессенджер без спама';
  });
  phone.addEventListener('input', () => {
    const raw = phone.value;
    const caret = phone.selectionStart;
    const digitsAfterCaret = raw.slice(caret).replace(/\D/g, '').length;
    const digits = phoneDigits(raw);
    phone.setCustomValidity(digits.length === 0 || digits.length === 10 ? '' : 'Введите 10 цифр номера после +7.');
    const formatted = maskPhone(digits);
    if (raw === formatted) return;
    phone.value = formatted;
    if (digitsAfterCaret && formatted) {
      let position = formatted.length;
      let remaining = digitsAfterCaret;
      while (position > 4 && remaining > 0) {
        position--;
        if (/\d/.test(formatted[position])) remaining--;
      }
      phone.setSelectionRange(position, position);
    }
  });
  form.addEventListener('input', () => { status.hidden = true; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (form === calculator && step < steps.length - 1) return;
    const customer = form.elements.namedItem('customer');
    if (!customer.value.trim()) {
      customer.setCustomValidity('Введите ваше имя.');
      customer.reportValidity();
      customer.addEventListener('input', () => customer.setCustomValidity(''), { once: true });
      return;
    }
    if (phoneDigits(phone.value).length !== 10) {
      phone.setCustomValidity('Введите 10 цифр номера после +7.');
      phone.reportValidity();
      return;
    }
    const channel = form.elements.namedItem('channel').value;
    const result = form === calculator ? 'Предварительная смета готова для просмотра.' : 'Поля заявки заполнены.';
    status.textContent = result + ' Выбран способ связи «' + channel + '». Данные не отправлены.';
    status.hidden = false;
  });
}

function goToStep(index) {
  showStep(index);
  $('h3', steps[index]).focus();
}

next.addEventListener('click', () => goToStep(step + 1));
back.addEventListener('click', () => goToStep(step - 1));
indicators.forEach((indicator, index) => indicator.addEventListener('click', () => goToStep(index)));
calculator.addEventListener('input', event => {
  if (!steps[3].contains(event.target)) updateEstimate();
});
showStep(0);
updateEstimate();

if ('IntersectionObserver' in window && !reducedMotion.matches) {
  const revealObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.remove('reveal-pending');
      revealObserver.unobserve(entry.target);
    }
  }, { threshold: .08 });

  const revealTargets = $$('.section-heading, .filters, .project-card, .split > *, .table-shell, .stats > *, .work-grid > *, .measure, .promo');
  for (const target of revealTargets) {
    if (target.getBoundingClientRect().top < innerHeight) continue;
    target.classList.add('reveal', 'reveal-pending');
    revealObserver.observe(target);
  }
}
