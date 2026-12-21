(function () {
'use strict';
const E = window.PrEngine;
const NS = 'http://www.w3.org/2000/svg';
const EXAMPLES = [['sales', 'Заявка → КП → договор'], ['invoice', 'Счёт поставщика'], ['returns', 'Возврат товара'], ['onboarding', 'Выход сотрудника']];
const TOPICS = [['заявки', 'Заявки'], ['счета', 'Счета'], ['возвраты', 'Возвраты'], ['выход', 'Выход сотрудника']];
const ACT = { keep: 'оставить', automate: 'автоматизировать', remove: 'убрать', merge: 'объединить' };
const KIND = { start: 'старт', task: 'задача', decision: 'решение', end: 'конец' };
const ERR = {
  unavailable: 'Сервис недоступен — примеры работают без него.',
  offline: 'Живой режим выключен — работают примеры.',
  timeout: 'Отчёт не собрался — попробуйте ещё раз.',
  stt_failed: 'Не расслышал — повторите, пожалуйста. Вопрос не потрачен.',
  model_format: 'Модель ответила не по формату — попробуйте ещё раз.',
  not_found: 'Не найдено: интервью закрыто или ссылка старше 30 суток.',
};
const SRC = { answer: 'из ответа', assume: 'допущение', edit: 'ваша правка' };
const MAX_REC_S = 30;
const MIC = 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm6-3h-2a4 4 0 0 1-8 0H6a6 6 0 0 0 5 5.9V21h2v-3.1a6 6 0 0 0 5-5.9z';
const ASM = [
  ['perMonth', 'заявок в месяц', 1], ['rate', 'ставка часа, ₽', 10], ['hoursPerPerson', 'часов работы человека в месяц', 1],
  ['handoffH', 'ожидание при передаче между ролями, ч', 0.5], ['autoFactor', 'время шага «авто» от ручного, доля', 0.05],
  ['taskMin', 'минут на задачу, если в тексте нет', 1], ['decisionMin', 'минут на решение, если в тексте нет', 1],
  ['loopShare', 'доля ветки-петли назад', 0.05], ['endShare', 'доля ветки сразу в конец', 0.05],
  ['dayH', 'рабочий день, ч', 1],
];
const STEP = { extract: 'Разбор', improve: 'Улучшения', stt: 'Речь', draft: 'Черновик', ask: 'Вопрос' };
let uid = 0;

const RU = /^ru/.test(new Intl.NumberFormat('ru-RU').resolvedOptions().locale);
const nf = (min, max = min) => {
  const f = new Intl.NumberFormat(RU ? 'ru-RU' : 'en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
  return (v, unit = '') => {
    const t = f.format(Math.round(v * 1e9) / 1e9);
    if (unit === '%' && v < 100 && t === f.format(100)) return '>99%';
    return (RU ? t : t.replace(/[,.]/g, (c) => (c > ',' ? ',' : '\u00a0'))) + unit;
  };
};
const n0 = nf(0);
const n1 = nf(1);
const n2 = nf(2);
const nv = nf(0, 1);
const rub = (v) => (Math.abs(v - Math.round(v)) < 0.005 ? n0(v) : n2(v)) + ' ₽';
const sec = (ms) => n1(ms / 1000) + ' с';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function put(el, text = '') { el.textContent = text; }
const attr = (el, k, v) => el.setAttribute(k, v);
const on = (el, event, fn) => el.addEventListener(event, fn);
const findId = (rows, id) => rows.find((x) => x.id === id);
const txt = (tag, text) => h(tag, { text });
const div = (name, kids) => h('div', { pr: name }, kids);
const group = (pr, label, kids) => h('div', { pr, role: 'group', 'aria-label': label }, kids);
const hint = (text) => h('span', { pr: 'tag', text });
const small = (text) => h('p', { pr: 'small', text });
const button = (attrs, kids) => h('button', { type: 'button', ...attrs }, kids);
const btn = (text, click) => button({ pr: 'btn pr-ghost', text, on: { click } });
const number = (attrs) => h('input', { pr: 'in', type: 'number', min: 0, step: 'any', inputmode: 'decimal', ...attrs });
function attrs(el, a) {
  for (const [k, v] of Object.entries(a || {})) {
    if (k === 'text') put(el, v);
    else if (k === 'pr') attr(el, 'class', 'pr-' + v);
    else if (k === 'on') for (const ev of Object.keys(v)) on(el, ev, v[ev]);
    else if (v != null && v !== false) attr(el, k, v === true ? '' : v);
  }
  return el;
}
function h(tag, a, kids) {
  const el = attrs(document.createElement(tag), a);
  kids?.forEach((c) => c && el.append(c));
  return el;
}
function s(tag, a, parent) {
  const el = attrs(document.createElementNS(NS, tag), a);
  parent?.appendChild(el);
  return el;
}
const roleVar = (id) => (id === E.SYS ? 'var(--ok)' : /^r[1-6]$/.test(id) ? 'var(--pr-' + id + ')' : 'var(--muted)');

function mount(root, opts) {
  opts = { api: '/api/process/', first: 'sales', motion: true, poll: 1000, ...opts };
  const media = (q) => window.matchMedia?.(q) || { matches: false };
  const mq = media('(prefers-reduced-motion: reduce)');
  const wq = media('(min-width: 900px)');
  const st = { data: null, name: null, mode: 'before', A: E.assume(), A0: null, ans: null, edited: {}, rep: null, mins: {}, over: {}, sel: null, width: 0, ext: new Set() };
  const iv = { id: null, count: 0, busy: false, view: 'start' };
  const cache = {};
  const arrow = 'pr-a' + ++uid;
  let calcB, calcA, cur, lay, sim, raf = 0, last = 0, onScreen = true;

  root.classList.add('pr');
  put(root);
  const exBar = group('ex', 'Примеры');
  const exHint = div('ex-hint');
  on(root, 'focusin', ({ target: t }) => {
    if ([exBar, gN].includes(t.parentNode)) t.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  });
  const exBtns = EXAMPLES.map(([name, text], i) => exBar.appendChild(button({ 'aria-pressed': 'false', text, on: {
    click() { root.classList.remove('pr-first'); loadExample(name); },
    keydown(e) {
      const next = exBtns[{ ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: exBtns.length - 1 }[e.key]];
      if (!next || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      next.focus();
    },
  } })));
  const title = h('h3', { class: 'pr-h' });
  const meta = h('p', { pr: 'meta' });
  const legend = h('ul', { pr: 'legend', 'aria-label': 'Роли' });
  const note = h('p', { pr: 'note' });
  const svg = s('svg', { pr: 'svg', role: 'group', 'aria-label': 'Схема процесса' });
  const defs = s('defs', {}, svg);
  [['', 'pr-arrow'], ['b', 'pr-arrow-b']].forEach(([k, cls]) => {
    const m = s('marker', { id: arrow + k, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 6.5, markerHeight: 6.5, orient: 'auto' }, defs);
    s('path', { d: 'M0 0.5L8 4L0 7.5z', class: cls }, m);
  });
  const pat = s('pattern', { id: arrow + 'h', width: 4, height: 4, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
  s('rect', { width: 4, height: 4, pr: 'hbg' }, pat);
  s('rect', { width: 1.6, height: 4, pr: 'hl' }, pat);
  const color = (el, id) => el.style.setProperty('--c', st.ext.has(id) ? 'var(--muted)' : roleVar(id));
  const gL = s('g', {}, svg);
  const gE = s('g', {}, svg);
  const gN = s('g', {}, svg);
  const gD = s('g', { 'aria-hidden': 'true' }, svg);
  const dots = [];
  for (let i = 0; i < 60; i++) dots.push(s('circle', { r: 3, pr: 'dot', visibility: 'hidden' }, gD));
  const more = {};
  const msg = h('p', { pr: 'msg', hidden: true });
  attr(svg, 'hidden', '');
  put(title, 'Загружаю пример…');
  title.classList.add('pr-wait');
  const hd = s('svg', { pr: 'hd', 'aria-hidden': 'true' });
  const wrap = div('wrap', [msg, div('stage', [hd, svg])]);
  const fin = () => {
    const end = wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2;
    wrap.classList.toggle('pr-fin', end);
    bar.classList.toggle('pr-sx', wrap.scrollWidth > wrap.clientWidth + 2);
    bar.classList.toggle('pr-sx-end', end);
  };
  on(wrap, 'scroll', fin);
  const dl0 = h('p', { pr: 'dl', 'aria-hidden': 'true' }, [h('i'), 'заявка в пути ·', h('i', { pr: 'q' }), 'ждёт у шага']);
  const nw = () => Math.round(Math.max(300, Math.min(520, wrap.clientWidth || 360)));

  const seg = group('seg', 'Было или стало');
  const modeBtn = {};
  const pressMode = (mode) => Object.keys(modeBtn).forEach((k) => attr(modeBtn[k], 'aria-pressed', k === mode));
  const modes = [['before', 'Было'], ['after', 'Стало']];
  modes.forEach(([m, t]) => {
    modeBtn[m] = seg.appendChild(button({ 'aria-pressed': String(m === 'before'), text: t, on: { click: () => setMode(m) } }));
  });
  function fmtDays(d, unit = ' раб. дн.') {
    const m = d * st.A.dayH * 60;
    if (m < 60 || d < .1) return m && m < 1 ? '< 1 мин' : n0(m, ' мин');
    return (isFinite(d) ? n1(d) : '> ' + E.OVER_DAYS) + unit;
  }
  const stat = {};
  const measures = [['hours', 'ч работы в месяц', n0, ' ч/мес'], ['rub', '₽ в месяц', n0, ' ₽'], ['days', 'Срок на заявку', fmtDays, '']];
  const stats = div('stats', measures.map(([k, u]) => {
    stat[k] = { num: h('div', { pr: 'num', text: '—' }), diff: div('diff'), val: null, raf: 0 };
    return div('stat', [stat[k].num, h('div', { pr: 'unit', text: u }), stat[k].diff]);
  }));
  const bar = div('bar', [div('row', [seg, h('span', { pr: 'hint' }, ['тап по шагу — подробности', h('span', { pr: 'scroll', text: ' · прокрутите вбок →' })])]), stats]);
  const sum = h('p', { pr: 'sum', hidden: true });

  const asmBox = div('fields');
  const asm = h('details', { pr: 'sec' }, [txt('summary', 'Допущения'),
    small('Цифры считает код из этих допущений.'), asmBox,
    div('acts', [btn('Сбросить допущения', reset)])]);

  function reset() {
    clearErrors();
    st.A = E.assume(st.A0);
    if (st.name === 'sales') {
      delete st.mins.s6;
      for (const field of costs) field.children[0].value = field.children[0].getAttribute('value');
    }
    st.edited = {};
    buildAsm();
    recalc();
  }

  const ivQ = h('p', { pr: 'ask', id: arrow + '-q', 'aria-live': 'polite' });
  const ivCnt = h('span', { pr: 'small' });
  const ivGot = h('p', { pr: 'got', hidden: true });
  const topics = group('topics', 'Какой процесс', TOPICS.map(([t, l]) =>
    button({ text: l, on: { click: () => begin(t, null) } })));
  const ta = h('textarea', { pr: 'ta', maxlength: 500, rows: 2,
    'aria-labelledby': arrow + '-q', 'aria-describedby': arrow + '-info' });
  const left = h('span', { pr: 'small', text: '0 / 500' });
  const send = button({ pr: 'btn', on: { click: submit } });
  let micOk = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  const mic = button({ pr: 'mic', 'aria-label': 'Ответить голосом', on: { click: micTap } });
  const micI = s('svg', { viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': 'true' }, mic);
  const micP = s('path', { d: MIC }, micI);
  const recT = h('span', { pr: 'small' });
  const lvI = h('i');
  const recBox = h('div', { pr: 'recbox', hidden: true }, [h('span', { pr: 'lv' }, [lvI]), recT]);
  const enough = btn('Хватит — строй отчёт', finish);
  const enoughHint = h('span', { pr: 'small', text: 'после трёх ответов' });
  const error = () => h('p', { pr: 'err', hidden: true, role: 'status' });
  const ivErr = error();
  const ivInfo = h('p', { pr: 'small', id: arrow + '-info' });
  const sendRow = div('row', [left, send]);
  const ans = div('ans', [mic, ta, recBox]);
  const enoughRow = div('row pr-left', [enough, enoughHint]);
  const clearTa = () => { ta.value = ''; put(left, '0 / 500'); };
  on(ta, 'input', () => { put(left, ta.value.length + ' / 500'); });
  let ready, retry;
  on(ta, 'focus', () => { if (ready === false) status(); });
  on(ta, 'keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (e.repeat) return;
    if (retry) status(); else submit();
  });
  const ivSec = h('section', { pr: 'sec pr-iv' }, [div('row', [txt('h3', 'Интервью'), ivCnt]),
    ivQ, ivGot, topics, ans, sendRow, enoughRow, ivErr, ivInfo]);

  const rep = h('section', { pr: 'rep', hidden: true, 'aria-label': 'Отчёт' });
  const top = error();
  function clearTop() { top.hidden = true; put(top); }

  const dl = h('section', { pr: 'sec' }, [txt('h3', 'Файл BPMN 2.0'),
    small('Открывается в bpmn.io и Camunda Modeler: дорожки по ролям, подписи веток, координаты схемы.'),
    div('acts', modes.map(([m, t]) => btn('Скачать .bpmn · ' + t, () => download(m))))]);

  const shade = h('div', { pr: 'shade', hidden: true, on: { click: closeSheet } });
  const sheet = h('div', { pr: 'sheet', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Шаг процесса' });
  root.classList.add('pr-first');
  let hours = false, request = 0;
  const limit = 100000;
  function clearError(t) {
    t.parentNode.querySelector('.pr-range')?.remove();
    t.removeAttribute('aria-describedby');
    attr(t, 'aria-invalid', false);
  }
  const clearErrors = () => root.querySelectorAll('.pr-range').forEach((el) => clearError(el.parentNode.querySelector('input')));
  function read(t, max, cash) {
    const v = +t.value;
    const ok = t.value !== '' && v >= 0 && (max === 1 ? v < 1 : v <= (max || Number.MAX_VALUE))
      && (!cash || /^(?:\d+|\d*\.\d{1,2})$/.test(t.value));
    if (ok) { clearError(t); return v; }
    let error = t.parentNode.querySelector('.pr-range');
    if (!error) {
      const id = 'pr-err-' + ++uid;
      error = h('span', { id, pr: 'range', role: 'alert' });
      t.parentNode.append(error);
      attr(t, 'aria-describedby', id);
    }
    attr(t, 'aria-invalid', true);
    const text = cash ? v >= 0 && v <= max && t.value ? 'До двух знаков после запятой.' : 'Введите от 0 до ' + n0(max) + (max === 100 ? '%.' : ' ₽.')
      : max === 1 ? 'От 0 до 1, не включая 1.' : max ? 'Введите 0–' + max + '. Правка не принята.' : 'Введите число от 0.';
    if (error.textContent !== text) put(error, text);
    return NaN;
  }
  function live(inp, saved, max, set, edited) {
    let changed = edited;
    on(inp, 'input', () => {
      const v = read(inp, max);
      if (v >= 0) set(v, true);
      else set(saved, changed);
    });
    on(inp, 'change', () => {
      const v = read(inp, max);
      if (v >= 0) { saved = v; changed = true; }
      else { inp.value = saved; attr(inp, 'aria-invalid', false); }
    });
  }
  const input = (label, set, max) => h('label', {}, [label, number({ max, 'aria-label': label, on: {
    input(e) { read(e.target, max); },
    change(e) {
      const v = read(e.target, max);
      if (v >= 0) set(v);
      else attr(e.target, 'aria-invalid', false);
      recalc();
    },
  } })]);
  const volume = input('Заявок в месяц', (v) => { st.A.perMonth = v; st.edited.perMonth = 1; buildAsm(); }, limit);
  const kp = input('Минут на КП', (v) => { st.mins.s6 = v; }, 960);
  const goals = ['Срок заявки', 'Часы людей'].map((text, i) => button({ text, on: { click: () => { hours = !!i; compare(); } } }));
  const result = h('div', { role: 'status' });
  const step = h('select', { name: 'step', pr: 'in', on: { change: price } });
  const costs = [
    ['rate', 'Цена часа, ₽', 800], ['share', 'Доля экономии, %', 50],
    ['setup', 'Внедрение, ₽', 48000], ['monthly', 'Расходы/мес., ₽', 2000],
  ].map(([name, label, value]) => h('label', {}, [label,
    number({ name, value, 'aria-label': label, max: name === 'share' ? 100 : 1e7, step: .01, on: { input: price } })]));
  const money = h('div', { role: 'status' });
  const volumeLink = h('a', { href: '#sales', text: 'Объём и минуты ↑' });
  const payback = h('details', { id: 'payback', pr: 'sec' }, [
    txt('summary', 'Окупаемость автоматизации'),
    div('costs', [h('label', {}, ['Шаг', step]), ...costs]),
    money, small('Цены для примера. В отчёте своя средняя ставка. Если расходы не снизятся, укажите 0%. Срок округляем вверх до месяца.'),
  ]);
  let rows;
  function price() {
    const row = findId(rows, step.value);
    const values = costs.map(({ children: [f] }) => read(f, +f.getAttribute('max'), true));
    const data = row && E.payback(row.hours, ...values);
    if (!row) put(money, 'Нет шагов для расчёта.');
    else if (!data) put(money, 'Проверьте значения.');
    else if (!isFinite(row.days)) put(money, 'Очередь продолжит расти. Окупаемость неизвестна.');
    else if (calcB.over) put(money, 'Сейчас очередь растёт. Уменьшите число заявок.');
    else {
      const { net, year, months } = data;
      const term = months == null ? (!net && !year ? 'В ноль' : 'Не окупится')
        : months ? n0(months) + ' мес.' : 'Сразу';
      put(money, 'Свободно ' + n2(row.hours) + ' ч/мес. · ');
      money.append(volumeLink);
      for (const [label, text] of [['В месяц после расходов', rub(net)], ['Окупаемость', term], ['За год с внедрением', rub(year)]]) {
        money.append(h('div', {}, [label, h('strong', { text })]));
      }
      return;
    }
    money.append(' ', volumeLink);
  }
  const sales = h('section', { id: 'sales', hidden: true }, [
    txt('b', 'Что автоматизировать первым?'),
    group('goal', 'Цель', goals), div('pair', [volume, kp]), result, payback,
  ]);

  function compare() {
    sales.hidden = st.name !== 'sales' || !calcB.steps.s6 || !calcB.steps.s4;
    if (sales.hidden) return;
    goals.forEach((g, i) => attr(g, 'aria-pressed', hours === !!i));
    volume.children[0].value = st.A.perMonth;
    kp.children[0].value = calcB.steps.s6.minutes;
    rows = E.report(base(), st.data.improve, st.over, st.A).options;
    const days = (d) => isFinite(d) ? n2(d) : 'очередь ↑';
    const names = { s2: 'Ввод заявки', s4: 'Смета', s5: 'Проверка данных', s6: 'КП', s11: 'Счёт' };
    const label = (r) => r.id === 's11' && !/счёт/.test(r.name) ? r.name : names[r.id] || r.name;
    const id = step.value || 's6';
    put(step);
    rows.forEach((r) => step.append(h('option', { value: r.id, text: label(r) })));
    step.value = findId(rows, id) ? id : rows[0]?.id || '';
    price();
    rows.sort((a, b) => hours ? b.hours - a.hours : a.days - b.days);
    const [a, b] = rows;
    const note = !st.A.perMonth ? 'Нет заявок.' : !a ? 'Нет автоматизаций.' :
      hours ? n2(a.hours) === n2(0) ? 'Часы не меняются.' :
      b && n2(a.hours) === n2(b.hours) ? label(a) + ' и ' + label(b) + ' одинаково снижают нагрузку на ' + n2(a.hours) + ' ч/мес.' : '' :
      !isFinite(a.days) ? 'Очередь растёт во всех вариантах.' :
      a.days >= calcB.days ? 'Срок не уменьшается.' :
      b && b.days - a.days < .1 ? 'Разрыв меньше 0,1 дня. Явного лидера нет.' : '';
    put(result);
    const source = (id) => st.mins[id] != null ? SRC.edit : findId(st.data.process.steps, id).minutes == null ? SRC.assume : 'из текста';
    result.append(small(`В таблице сравниваем время. КП — ${source('s6')}, смета — ${nv(calcB.steps.s4.minutes)} мин (${source('s4')}). Прочие минуты в основном условны.`));
    const over = calcB.over || rows.some((r) => !isFinite(r.days));
    const { role } = calcB.steps.s6;
    const person = findId(st.data.process.roles, role);
    if (st.A.perMonth && calcB.roles[role]) result.append(small(`${person.name} загружен на ${n2(calcB.roles[role].rho * 100, '%')}. Замерьте время КП и загрузку.`));
    if (note) result.append(txt('b', note));
    if (st.A.perMonth && a) {
      if (over && (hours || isFinite(a.days))) result.append(small('↑ Очередь растёт. Срок не определён.'));
      const table = h('table', { class: note ? 'pr-options' : 'pr-options pr-pick' });
      const row = (tag, ...cells) => table.append(h('tr', {}, cells.map((text, i) => h(i ? tag : 'th', { text, scope: tag === 'th' ? 'col' : !i ? 'row' : null }))));
      row('th', 'Один шаг', 'Меньше ч/мес.', 'Раб. дней');
      row('td', 'Без изменений', '—', days(calcB.days));
      if (!note) result.append(txt('b', label(a) + (hours ? ' сокращает нагрузку на ' + n2(a.hours) + ' ч/мес.' : ' даёт кратчайший срок — ' + days(a.days) + ' раб. дн.')));
      rows.forEach((r) => row('td', label(r), n2(r.hours), days(r.days)));
      result.append(table);
    }
  }

  const body = div('body', [title, sales, meta, legend, note, dl0, wrap]);
  root.append(exHint, exBar, top, body, bar, sum, rep, asm, ivSec, dl, shade, sheet);
  on(document, 'keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  async function api(path, data) {
    const fd = data instanceof FormData;
    const init = { cache: 'no-store' };
    if (path === 'status') init.signal = AbortSignal.timeout(10000);
    if (data !== undefined) {
      init.method = 'POST';
      init.body = fd ? data : JSON.stringify(data);
      if (!fd) init.headers = { 'Content-Type': 'application/json' };
    }
    let r;
    try { r = await fetch(opts.api + path, init); } catch (e) { throw { code: 'unavailable' }; }
    if (path === 'status' && r.status !== 200) {
      r.body?.cancel().catch(() => {});
      return {};
    }
    const body = await r.json().catch(() => null);
    if (!r.ok || (!body && r.status !== 202)) throw { code: body?.code || (r.status >= 500 || !body ? 'unavailable' : 'http_' + r.status), message: body?.message };
    return body || {};
  }
  const ivPath = (id = iv.id) => 'interviews/' + encodeURIComponent(id);

  function press(n) {
    const i = EXAMPLES.findIndex(([id]) => id === n);
    exBtns.forEach((b, k) => attr(b, 'aria-pressed', k === i));
    put(exHint, i < 0 ? 'Примеры' : 'Пример ' + (i + 1) + ' из ' + exBtns.length);
    const b = exBtns.find((x) => x === document.activeElement) || exBtns[i];
    if (b) exBar.scrollLeft = b.offsetLeft - 16;
  }
  const anchor = () => location.hash === '#payback' ? payback : location.hash === '#sales' ? sales : null;
  function scrollSales() {
    const target = anchor();
    if (target === payback) payback.open = true;
    target?.scrollIntoView();
  }
  async function loadExample(name) {
    const token = ++request;
    if (!anchor() || name !== 'sales') setHash(null);
    clearTop();
    if (iv.id) quit();
    try {
      if (!cache[name]) {
        const data = opts.examplesBase
          ? await fetch(opts.examplesBase + name + '.json').then((r) => { if (!r.ok) throw 0; return r.json(); })
          : await api('examples/' + name);
        if (token === request) cache[name] = data;
      }
    } catch (e) {
      if (token !== request) return;
      press(st.name);
      if (!st.data) {
        put(title);
        body.hidden = bar.hidden = true;
      }
      top.hidden = false;
      put(top, 'Не удалось открыть «' + (EXAMPLES.find(([id]) => id === name)?.[1] || name) + '». ');
      top.append(btn('Повторить', () => loadExample(name)));
      top.scrollIntoView({ block: 'center' });
      return;
    }
    if (token === request && !iv.id) {
      if (st.ans) Object.assign(st, { ans: null, A0: null, rep: null, A: E.assume(), edited: {} });
      show(cache[name], name);
      press(name);
      if (name === 'sales') scrollSales();
    }
  }

  function show(data, name) {
    clearErrors();
    st.data = data;
    st.name = name;
    st.mins = {};
    st.over = {};
    closeSheet();
    st.ext = E.externals(data.process);
    st.A.people = Object.fromEntries(data.process.roles.map(({ id }) => [id, st.A.people[id] || 1]));
    put(title, data.process.title || data.title || 'Процесс');
    put(meta);
    const rows = (data.steps || []).map((x) => ({ k: x.step || x.name, ...x }));
    const names = [...new Set(rows.map((x) => x.k))];
    if (names.length || name === 'draft') meta.append(name === 'draft' ? 'После ответа ' + iv.count + (names.length ? ': ' : '') : name === 'report' ? 'Интервью: ' : 'Записанный прогон: ');
    modeBtn.after.disabled = name === 'draft';
    names.forEach((k, i) => {
      const rs = rows.filter((x) => x.k === k);
      const total = (key) => rs.reduce((a, x) => a + (x[key] || 0), 0);
      if (i) meta.append(' → ');
      meta.append(txt('b', STEP[k] || k), ' ' + sec(total('ms')) + ' · ' + n2(total('rub')) + ' ₽' + (rs.length < 2 ? '' : name === 'report' ? ' ×' + rs.length : ' (попыток: ' + rs.length + ')'));
    });
    const fl = data.process.flags || {};
    const nt = data.improve?.flags?.numbers_in_text || [];
    const extra = [];
    if (fl.unquoted?.length) extra.push('без цитаты в тексте: ' + fl.unquoted.length);
    if (fl.numbers_dropped?.length) extra.push('код отсёк чисел без опоры: ' + fl.numbers_dropped.length);
    if (nt.length) extra.push('цифр в советах очищено: ' + nt.length);
    if (extra.length) meta.append(' · ' + extra.join(' · '));
    buildAsm();
    msg.hidden = true;
    svg.removeAttribute('hidden');
    title.classList.remove('pr-wait');
    recalc();
  }

  const base = () => E.withAnswers(st.data.process, { ...st.A, minutes: { ...st.A.minutes, ...st.mins } });
  const srcOf = (k) => st.edited[k] ? 'edit' : st.ans?.includes(k === 'perMonth' ? 'volume' : k) ? 'answer' : 'assume';

  function recalc() {
    if (!st.data) return;
    const b = base();
    const a = E.after(b, st.data.improve, st.over, st.A);
    try {
      calcB = E.calc(b, st.A);
      calcA = E.calc(a, st.A);
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      cur = sim = null;
      put(money);
      put(top, e.message);
      top.hidden = false;
      body.hidden = bar.hidden = rep.hidden = sum.hidden = true;
      return;
    }
    clearTop();
    body.hidden = bar.hidden = false;
    cur = st.mode === 'before' ? b : a;
    render();
  }

  function render() {
    st.wide = wq.matches;
    wrap.classList.toggle('pr-wide', st.wide);
    const W = nw();
    st.width = st.wide ? 0 : W;
    const res = st.mode === 'before' ? calcB : calcA;
    lay = st.wide ? E.pool(cur) : E.layout(cur, { width: W });
    const x0 = lay.head || 0;
    const width = lay.width - x0;
    attrs(svg, { viewBox: x0 + ' 0 ' + width + ' ' + lay.height, width, height: lay.height });
    wrap.style.setProperty('--pr-w', st.wide ? width + 'px' : '');
    wrap.style.setProperty('--pr-head', x0 + 'px');
    drawLanes(res);
    put(gE);
    lay.edges.forEach((e) => {
      s('path', { d: E.pathD(e.pts, 6), pr: 'e' + (e.back ? ' pr-back' : ''), 'marker-end': 'url(#' + arrow + (e.back ? 'b' : '') + ')' }, gE);
      if (e.lab) s('text', { x: e.lab.x, y: e.lab.y, 'text-anchor': e.lab.a, pr: 'el pr-halo', text: e.label }, gE);
    });
    const byId = Object.fromEntries(cur.steps.map((x) => [x.id, x]));
    Object.values(lay.nodes).forEach((n) => {
      const id = n.id;
      let g = gN.querySelector('[data-id="' + id + '"]');
      if (!g) {
        g = s('g', { 'data-id': id, pr: 'node pr-in', role: 'button' }, gN);
        on(g, 'click', () => openSheet(id));
        on(g, 'keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openSheet(id); } });
      }
      g.classList.remove('pr-out');
      attr(g, 'tabindex', 0);
      drawNode(g, n, byId[id], res.steps[id]);
      g.style.transform = 'translate(' + n.cx.toFixed(1) + 'px,' + n.cy.toFixed(1) + 'px)';
    });
    [...gN.children].forEach((g) => {
      if (lay.nodes[g.getAttribute('data-id')]) return;
      g.classList.remove('pr-sel');
      g.classList.add('pr-out');
      attr(g, 'tabindex', -1);
      setTimeout(() => { if (g.classList.contains('pr-out')) g.remove(); }, 400);
    });
    Object.keys(more).forEach((k) => { more[k].remove(); delete more[k]; });
    drawLegend(res);
    drawStats(res);
    compare();
    drawReport();
    const summary = st.data.improve?.summary;
    sum.hidden = st.mode !== 'after' || !!st.rep || !summary;
    put(sum, summary ? 'Модель: ' + summary : '');
    sim = E.createSim(cur, res, lay, { seed: 11 });
    drawDots();
    kick();
    fin();
    if (st.sel) fillSheet();
  }

  function drawNode(g, n, step, info) {
    put(g);
    attr(g, 'class', 'pr-node' + (g.classList.contains('pr-in') ? ' pr-in' : '') + (st.sel === n.id ? ' pr-sel' : ''));
    color(g, step.auto ? E.SYS : step.role);
    attr(g, 'aria-label', KIND[step.kind] + ': ' + step.name);
    const hot = info && info.level !== 'ok' && (step.kind === 'task' || step.kind === 'decision');
    if (hot) g.classList.add('pr-hot');
    const lh = n.pool ? 14 : 12;
    const k = n.pool ? 1.2 : 1;
    const lines = (x, y0, cls, anchor) => {
      const t = s('text', { class: cls, 'text-anchor': anchor || 'start' }, g);
      n.lines.forEach((l, i) => s('tspan', { x, y: y0 + i * lh, text: l }, t));
    };
    const badge = (x, y) => {
      s('rect', { x: x - 15 * k, y: y - 7 * k, width: 30 * k, height: 14 * k, rx: 7 * k, pr: 'auto' }, g);
      s('text', { x, y: y + 3.5 * k, 'text-anchor': 'middle', pr: 'autot', text: 'авто' }, g);
    };
    if (n.kind === 'task') {
      const w = n.sw;
      const hh = n.sh;
      if (hot) s('rect', { x: -w / 2 - 3, y: -hh / 2 - 3, width: w + 6, height: hh + 6, rx: 12, pr: 'hotbg' }, g);
      const ex = st.ext.has(step.role) && !step.auto;
      s('rect', { x: -w / 2, y: -hh / 2, width: w, height: hh, rx: 9, pr: 'box' + (ex ? ' pr-bx' : '') }, g);
      if (!n.pool) s('rect', { x: -w / 2 + 4, y: -hh / 2 + 6, width: ex ? 5 : 3.5, height: hh - 12, rx: 1.75, class: ex ? 'pr-hatch' : 'pr-stripe', fill: ex ? 'url(#' + arrow + 'h)' : null }, g);
      lines(n.pool ? 0 : -w / 2 + 13, 4 - ((n.lines.length - 1) * lh) / 2, 'pr-t', n.pool && 'middle');
      if (step.auto) badge(n.pool ? 23 - w / 2 : w / 2 - 19, n.pool ? -hh / 2 - 4 : -hh / 2);
    } else {
      const r = n.sw / 2;
      if (n.kind === 'decision') {
        if (hot) s('path', { d: `M0 ${-r - 4}L${r + 4} 0L0 ${r + 4}L${-r - 4} 0Z`, pr: 'hotbg' }, g);
        s('path', { d: `M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`, pr: 'gw' }, g);
        s('path', { d: 'M-5 -5L5 5M5 -5L-5 5', pr: 'gwx' }, g);
        if (step.auto) badge(n.pool ? 0 : -r - 21, n.pool ? -r - 10 : 0);
      } else {
        s('circle', { r, pr: 'ev pr-' + n.kind, 'stroke-width': n.kind === 'end' ? 3 : 1.8 }, g);
        if (n.kind === 'end') s('circle', { r: 5, pr: 'evd' }, g);
      }
      lines(n.pool ? n.tx : n.lx - n.cx, n.pool ? n.ty : 4 - ((n.lines.length - 1) * 12) / 2, 'pr-ts', n.ta);
    }
    if (hot && n.kind === 'task' && info.queueN >= 0.5) {
      const q = 'очередь ' + (isFinite(info.queueN) ? n0(Math.max(1, info.queueN)) : 'растёт') + ' · ждут ' + fmtDays(info.queueDays);
      const t = s('text', { pr: 'ql pr-halo' }, g);
      (n.pool ? q.split(' · ') : [q]).forEach((l, i) => s('tspan', { x: -n.sw / 2, y: n.sh / 2 + 13 + i * lh, text: l }, t));
    }
  }

  function drawLanes(res) {
    put(gL); put(hd);
    if (!lay.pool) return;
    const x = lay.head;
    const w = x + 1;
    attrs(hd, { viewBox: x + ' 0 ' + w + ' ' + lay.height, width: w, height: lay.height });
    const vtext = (x, y, ls, cls, g) => {
      const t = s('text', { class: cls, 'text-anchor': 'middle', transform: 'translate(' + x + ' ' + y + ') rotate(-90)' }, g);
      ls.forEach((l, i) => s('tspan', { x: 0, y: (i - (ls.length - 1) / 2) * 14 + 4, text: l }, t));
    };
    s('rect', { x, width: w, height: lay.height, pr: 'hbk' }, hd);
    [gL, hd].forEach((g) => s('rect', { x: x + 0.5, y: 0.5, width: lay.width - w, height: lay.height - 1, rx: 6, pr: 'pool' }, g));
    lay.lanes.forEach((l) => {
      const R = res.roles[l.role];
      const ex = st.ext.has(l.role);
      s('rect', { x: l.x, y: l.y, width: l.w, height: l.h, pr: 'lb' }, gL);
      const g = s('g', { pr: 'lane' + (R && R.level !== 'ok' ? ' pr-hot' : '') }, hd);
      color(g, l.role);
      s('rect', { x: l.x, y: l.y, width: lay.head, height: l.h, pr: 'lh' + (ex ? ' pr-lx' : ''), fill: ex ? 'url(#' + arrow + 'h)' : null }, g);
      vtext(l.x + lay.head / 2, l.y + l.h / 2, l.lines, 'pr-lt', g);
    });
  }

  function drawLegend(res) {
    put(legend);
    cur.roles.forEach((r) => {
      const R = res.roles[r.id];
      const ex = st.ext.has(r.id);
      if (!R && r.id !== E.SYS && !(ex && cur.steps.some((x) => x.role === r.id))) return;
      const li = h('li', { class: R ? 'pr-' + R.level : ex ? 'pr-ext' : '' }, [h('i'), r.name, txt('em', R ? n0(R.rho * 100, '%') : ex ? 'внешний' : 'авто')]);
      color(li, r.id);
      legend.append(li);
    });
    const b = res.roles[res.bottleneck];
    const load = b && n0(b.rho * 100, '%');
    const name = findId(cur.roles, res.bottleneck)?.name;
    note.className = 'pr-note' + (b && b.level !== 'ok' ? ' pr-bad' : '');
    put(note, !b ? '' : b.level === 'over'
      ? `${name} не справляется: загрузка ${load}, очередь растёт.`
      : b.level === 'hot' ? `Узкое место — ${name}, загрузка ${load}, заявки ждут.`
        : `Узких мест нет: больше всех загружен ${name} — ${load}.`);
  }

  function drawStats(c) {
    const show = st.mode === 'after';
    measures.forEach(([k, , f, unit]) => {
      tween(k, c[k], v => f(v, k === 'days' ? ' дн.' : ''));
      const el = stat[k].diff;
      const v = calcA[k] - calcB[k];
      const r = Math.round(k === 'days' ? v * 1e9 : v);
      el.className = 'pr-diff' + (show && r ? r < 0 ? ' pr-good' : ' pr-worse' : '');
      const a = f(Math.abs(v));
      const sign = a[0] === '<' ? r < 0 ? 'выигрыш ' : 'рост ' : r < 0 ? '−' : '+';
      el.textContent = !show || !isFinite(calcA[k]) ? '' : !isFinite(v) ? 'было ' + a : r ? sign + a + unit : 'без изменений';
    });
  }

  function tween(k, to, f) {
    const o = stat[k];
    cancelAnimationFrame(o.raf);
    const from = o.val;
    o.val = to;
    if (from == null || !isFinite(from) || !isFinite(to) || reduced()) return put(o.num, f(to));
    const t0 = performance.now();
    const step = t => {
      const p = Math.min(1, (t - t0) / 700);
      put(o.num, f(to + (from - to) * (1 - p) ** 3));
      if (p < 1) o.raf = requestAnimationFrame(step);
    };
    o.raf = requestAnimationFrame(step);
  }

  function drawReport() {
    rep.hidden = !st.rep;
    dl.hidden = !!st.rep;
    if (!st.rep) return;
    const R = E.report(base(), st.data.improve, st.over, { ...st.A, minutes: null, wait_hours: null }, st.ans);
    const A = R.A;
    const p = st.data.process;
    const roleName = id => findId(p.roles, id)?.name || id;
    const tag = k => h('span', { pr: 'src pr-' + k, text: SRC[k] });
    const minTag = id => tag(st.mins[id] != null ? 'edit' : R.src.minutes[id]);
    const sub = (t) => txt('h4', t);
    put(rep);
    const cmp = div('cmp', [h('span'), ...modes.map(([, t]) => txt('b', t))]);
    measures.forEach(([k, l, f]) =>
      cmp.append(...[l, f(R.before[k]), f(R.after[k])].map(t => txt('span', t))));
    const worst = h('ol', { pr: 'worst' }, R.worst.map((w) => {
      const why = div('why', [n0(w.minutes) + ' мин за проход ', minTag(w.id)]);
      if (w.v > 1.005) why.append(' · ' + n2(w.v) + ' прохода на заявку — возвраты на доработку');
      why.append(` · загрузка роли «${roleName(w.role)}» ${n0(w.rho * 100, '%')}`, w.level === 'over' ? ' — не справляется' : w.level === 'hot' ? ' — заявки ждут' : '');
      return h('li', {}, [txt('b', w.name), h('div', { pr: 'big', text: n0(w.hours) + ' ч · ' + n0(w.rub) + ' ₽ в месяц' }), why]);
    }));
    const f = R.first;
    const firstBox = f ? h('div', {}, [txt('b', f.name),
      h('div', { pr: 'big pr-good', text: '−' + n0(f.hours) + ' ч и −' + n0(f.rub) + ' ₽ в месяц' }),
      h('div', { pr: 'why', text: 'на заявку: ' + fmtDays(R.before.days) + ' → ' + fmtDays(f.days) + (f.how ? ' · как: ' + f.how : '') })])
      : small('Модель не предлагает автоматизировать шаги.');
    const kv = h('dl', { pr: 'kv' });
    const row = (k, v) => kv.append(txt('dt', k), h('dd', {}, v));
    row('заявок в месяц', [n0(A.perMonth) + ' ', tag(srcOf('perMonth'))]);
    row('ставка часа', [n0(A.rate) + ' ₽ ', tag(srcOf('rate'))]);
    const ms = Object.keys(R.src.minutes);
    const mAns = ms.filter((id) => st.mins[id] == null && R.src.minutes[id] === 'answer').length;
    row('минуты шагов', [mAns + ' из ' + ms.length + ' ', tag('answer'), ' · остальные ' + n0(A.taskMin) + ' на задачу, ' + n0(A.decisionMin) + ' на решение ', tag('assume')]);
    const ws = Object.keys(R.src.wait);
    const wAns = ws.filter((id) => R.src.wait[id] === 'answer').length;
    row('ожидание', [wAns + ' из ' + ws.length + ' передач ', tag('answer'), ' · остальные по ' + nv(A.handoffH) + ' ч ', tag('assume')]);
    row('людей в ролях', Object.keys(R.before.roles).map((r) => h('span', { pr: 'nw' }, [roleName(r) + ' — ' + nv(A.people[r] || 1) + ' ', tag(srcOf(r + '.people'))])));
    row('часов человека', [n0(A.hoursPerPerson) + ' в месяц ', tag(srcOf('hoursPerPerson'))]);
    const link = location.origin + location.pathname + '#report=' + st.rep;
    const said = h('p', { pr: 'small', role: 'status' });
    const copy = () => (navigator.clipboard?.writeText(link) || Promise.reject())
      .then(() => put(said, 'Ссылка скопирована — отчёт открывается по ней 30 суток.'), () => put(said, 'Скопируйте ссылку: ' + link));
    const mail = /^[^\s@?&/]+@[^\s@?&/]+$/.test(opts.mail || '') && h('a', { pr: 'btn', text: 'Обсудить внедрение',
      href: 'mailto:' + opts.mail + '?subject=' + encodeURIComponent('Обсудить внедрение: ' + (p.title || 'процесс')) + '&body=' + encodeURIComponent('Отчёт: ' + link) });
    const summary = st.data.improve?.summary;
    rep.append(txt('h3', 'Где теряете часы и рубли'), cmp, sub('Больше всего теряется'), worst, sub('Автоматизировать первым'), firstBox,
      summary ? small('Модель: ' + summary) : '', sub('Откуда цифры'), kv,
      div('acts', [txt('span', 'Скачать .bpmn'), ...modes.map(([m, t]) => btn(t, () => download(m)))]),
      div('acts', [btn('Ссылка на отчёт', copy), mail]), said);
  }

  function setMode(m) {
    if (m === st.mode || !st.data) return;
    st.mode = m;
    pressMode(m);
    recalc();
  }

  const reduced = () => !opts.motion || mq.matches;
  const running = () => sim && !reduced() && onScreen && !document.hidden;
  function kick() { if (!raf && running()) { last = 0; raf = requestAnimationFrame(frame); } }
  function frame(t) {
    raf = 0;
    if (!running()) { drawDots(); return; }
    if (last) sim.advance((t - last) / 1000);
    last = t;
    drawDots();
    raf = requestAnimationFrame(frame);
  }
  function drawDots() {
    dl0.hidden = !sim || reduced();
    const snap = sim && !reduced() ? sim.snapshot() : { dots: [], more: {} };
    dots.forEach((c, i) => {
      const d = snap.dots[i];
      if (!d) { attr(c, 'visibility', 'hidden'); return; }
      attrs(c, { visibility: 'visible', cx: d.x.toFixed(1), cy: d.y.toFixed(1),
        class: 'pr-dot' + (d.kind === 'queue' ? ' pr-q' : '') });
    });
    Object.keys(lay?.nodes || {}).forEach((id) => {
      const m = snap.more[id];
      if (!m) { more[id]?.setAttribute('visibility', 'hidden'); return; }
      const n = lay.nodes[id];
      if (!more[id]) more[id] = s('text', { pr: 'more pr-halo' }, gD);
      attrs(more[id], { visibility: 'visible', x: (n.sx + 4 + 12 * 6.5).toFixed(1), y: (n.top - 4).toFixed(1), text: '+' + m });
    });
  }
  if (window.IntersectionObserver) new IntersectionObserver((es) => { onScreen = es.at(-1).isIntersecting; kick(); }).observe(svg);
  on(document, 'visibilitychange', kick);
  mq.addEventListener?.('change', () => { drawDots(); kick(); });
  let rt = 0;
  const relayout = () => { clearTimeout(rt); rt = setTimeout(() => { fin(); if (cur && (wq.matches !== st.wide || (st.wide ? 0 : nw()) !== st.width)) render(); }, 150); };
  on(window, 'resize', relayout);

  const selectNode = (id) => gN.querySelectorAll('.pr-node').forEach((g) => g.classList.toggle('pr-sel', g.getAttribute('data-id') === id));
  const controls = () => [...sheet.querySelectorAll('button:enabled,input')];
  on(sheet, 'keydown', (e) => {
    if (e.key !== 'Tab') return;
    const c = controls();
    if (e.shiftKey) c.reverse();
    if (e.target === c.at(-1)) {
      e.preventDefault();
      c[0].focus();
    }
  });
  function openSheet(id) {
    st.sel = id;
    selectNode(id);
    fillSheet();
    sheet.hidden = shade.hidden = false;
    sheet.scrollTop = 0;
    controls()[0].focus();
  }
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = shade.hidden = true;
    const g = gN.querySelector('.pr-sel');
    st.sel = null;
    selectNode(null);
    (g || modeBtn[st.mode]).focus();
  }

  function fillSheet() {
    const focused = controls().indexOf(document.activeElement);
    const p = st.data.process;
    const step = findId(p.steps, st.sel);
    if (!step) { closeSheet(); return; }
    const role = findId(p.roles, step.role)?.name || step.role;
    const acts = E.actions(p, st.data.improve, st.over);
    const a = acts[step.id] || { action: 'keep', how: '', risk: '' };
    const advice = (st.data.improve?.changes || []).find((c) => c.step === step.id);
    const info = (st.mode === 'before' ? calcB : calcA).steps[step.id] || calcB.steps[step.id];
    const fl = p.flags || {};
    const unq = !step.quote || fl.unquoted?.includes(step.id);
    const dropped = (field) => (fl.numbers_dropped || []).filter((d) => d.step === step.id && d.field === field)
      .map((d) => hint('модель назвала ' + d.value + (field === 'minutes' ? '' : ' ч') + ', в цитате числа нет — отброшено'));
    const work = step.kind === 'task' || step.kind === 'decision';
    put(sheet);
    const kv = h('dl', { pr: 'kv' });
    const row = (k, v) => kv.append(txt('dt', k), h('dd', {}, [].concat(v)));
    const chip = h('span', { pr: 'role' }, [h('i'), role]);
    color(chip, step.role);
    row('Кто делает', a.action === 'automate' ? [chip, hint('в «Стало» — Система, авто')] : chip);
    row('Откуда', unq ? hint('шаг добавила модель, в тексте цитаты нет') : [h('span', { pr: 'quote', text: '«' + step.quote + '»' }), hint('цитата из описания')]);
    if (work) {
      const orig = st.A.minutes[step.id] ?? step.minutes;
      const edited = st.mins[step.id] != null;
      const val = st.mins[step.id] ?? orig ?? E.rawMinutes(step, st.A);
      const tag = hint('');
      const setTag = () => put(tag, st.mins[step.id] != null ? SRC.edit : orig == null ? SRC.assume : st.ans ? SRC.answer : 'число из текста');
      setTag();
      const inp = number({ max: 960, value: val, 'aria-label': 'минут на шаг' });
      live(inp, val, 960, (v, edit) => {
        if (step.id === 's6') clearError(kp.children[0]);
        if (edit) st.mins[step.id] = v; else delete st.mins[step.id];
        setTag();
        const keep = st.sel;
        st.sel = null;
        recalc();
        st.sel = keep;
        selectNode(keep);
      }, edited);
      row('Минут на шаг', [div('mf', [inp, tag]), ...dropped('minutes')]);
      const w = info?.wait;
      const source = info?.waitSrc === 'text' ? (st.ans ? SRC.answer : 'из текста') : 'передача между ролями, допущение';
      row('Ждёт перед', [txt('span', w > 0 ? n1(w) + ' ч — ' + source : 'не ждёт'), ...dropped('wait_hours')]);
      if (info && Math.abs(info.v - 1) > 0.005) row('Проходов', txt('span', n2(info.v) + ' на заявку — из-за возвратов'));
    }
    const ex = st.ext.has(step.role);
    if (ex) row('Внешний', hint('участник вне компании: его время идёт в дни на заявку, не в часы и рубли'));
    const allowed = { keep: true, automate: work && !ex, remove: step.kind === 'task' && !ex, merge: advice?.action === 'merge' };
    const sg = group('seg', 'Решение для «Стало»');
    Object.keys(ACT).forEach((k) => {
      if (k === 'merge' && !allowed.merge) return;
      sg.append(button({ 'aria-pressed': String(a.action === k), disabled: !allowed[k],
        text: ACT[k], on: { click: () => { st.over[step.id] = k; if (advice?.action === k) delete st.over[step.id]; recalc(); } } }));
    });
    const mergeTo = advice?.merge_into && findId(p.steps, advice.merge_into);
    row('В «Стало»', [sg].concat(mergeTo ? [hint('объединить — с шагом «' + mergeTo.name + '»')] : [],
      !work ? [hint('старт и конец остаются')] : []));
    row('Совет модели', advice ? txt('span', (advice.action !== 'keep' ? ACT[advice.action] + '. ' : '') + (advice.how || '')) : hint('модель не предлагает менять'));
    if (advice?.risk) row('Риск', txt('span', advice.risk));
    sheet.append(div('grab'), button({ pr: 'x', 'aria-label': 'Закрыть', text: '×', on: { click: closeSheet } }),
      txt('h3', step.name), h('div', { pr: 'small', text: KIND[step.kind] + ' · ' + step.id }), kv);
    controls()[focused]?.focus();
  }

  function buildAsm() {
    put(asmBox);
    const field = (label, val, stepv, key, set) => {
      const max = key === 'perMonth' ? limit : key.endsWith('Share') ? 1 : null;
      const inp = number({ max, 'aria-label': label, step: max === 1 ? 'any' : stepv, value: max === 1 ? val : +val.toFixed(3) });
      const src = srcOf(key);
      const small = h('small', { class: src === 'answer' ? 'pr-ans-t' : null, text: SRC[src] });
      live(inp, val, max, (v, edit) => {
        set(v);
        if (key === 'perMonth') clearError(volume.children[0]);
        if (edit) st.edited[key] = 1; else delete st.edited[key];
        put(small, SRC[srcOf(key)]);
        small.className = srcOf(key) === 'answer' ? 'pr-ans-t' : '';
        recalc();
      }, st.edited[key]);
      asmBox.append(h('label', { pr: 'f' }, [h('span', {}, [label, small]), inp]));
    };
    ASM.forEach(([k, label, stp]) => field(label, st.A[k], stp, k, (v) => { st.A[k] = k === 'dayH' || k === 'hoursPerPerson' ? Math.max(v, 0.5) : v; }));
    (st.data?.process.roles || []).filter((r) => !st.ext.has(r.id)).forEach((r) => field('людей в роли «' + r.name + '»', st.A.people[r.id] || 1, 1, r.id + '.people', (v) => { st.A.people[r.id] = Math.max(v, 0.1); }));
  }

  async function status() {
    if (ready === false) ivErr.hidden = true;
    ready = retry = undefined;
    lock(false, 'Проверяю бюджет…');
    const { live, interview_live: ok, budget_rub: cap, spent_rub: spent, interview_worst_rub: cost } =
      await api('status').catch(() => ({}));
    ready = false;
    let info = live === false ? ERR.offline : '';
    if ([cap, spent, cost].every(Number.isFinite) && cap > 0 && spent >= 0 && cost > 0) {
      const need = spent + cost;
      const covers = ok === undefined ? (Math.round(need * 100) + 1) / 100 <= cap : ok;
      ready = live === true && covers === true && need <= cap + .01;
      if (ready) info = 'осталось на сегодня ' + rub(cap - spent) + ' из ' + rub(cap);
      else if (need > cap || live === true && covers === false) info = 'Не хватает бюджета на интервью. Примеры доступны.';
    }
    retry = !info;
    lock(false, info || 'Сервис недоступен. Enter — проверить ещё раз.');
    opts.onStatus?.(ready);
  }

  function ivFail(e) {
    ivErr.hidden = false;
    put(ivErr, e.message || ERR[e.code] || 'Не получилось: ' + e.code);
  }

  function view(v) {
    iv.view = v;
    const ask = v === 'ask';
    topics.hidden = v !== 'start';
    ans.hidden = sendRow.hidden = v === 'build' || (ask && !iv.q);
    mic.hidden = !ask || !micOk;
    enoughRow.hidden = ivCnt.hidden = !ask;
    put(send, ask ? 'Ответить' : 'Начать');
    ta.placeholder = ask ? 'Ответ своими словами или «не знаю»' : 'или своими словами: какой процесс разобрать';
    if (v === 'start') { put(ivQ, 'Какой процесс разберём?'); ivGot.hidden = true; }
  }

  let tick = 0;
  function lock(on, label) {
    iv.busy = on;
    ta.disabled = mic.disabled = on;
    enough.disabled = on || iv.count < 3;
    for (const b of [send, ...topics.children]) b.disabled = on || !iv.id && !ready;
    clearInterval(tick);
    if (!on) return put(ivInfo, label);
    const t0 = Date.now();
    const paint = () => { put(ivInfo, label + '… ' + sec(Date.now() - t0)); };
    paint();
    tick = setInterval(paint, 250);
  }

  function submit() {
    const text = ta.value.trim();
    if (iv.view === 'start') begin(null, text);
    else if (!text) ivFail({ message: 'Ответьте текстом, голосом или «не знаю».' });
    else answer({ text });
  }

  async function begin(topic, text) {
    if (iv.busy || iv.id || !ready) return;
    ivErr.hidden = true;
    if (!topic && !text) return ivFail({ message: 'Выберите подсказку или опишите процесс парой слов.' });
    lock(true, 'Готовлю первый вопрос');
    let r;
    try { r = await api('interviews', { topic, text }); } catch (e) { ivFail(e); return status(); }
    lock(false);
    Object.assign(iv, { id: r.id, count: 0 });
    Object.assign(st, { ans: [], A0: E.assume(), A: E.assume(), edited: {}, rep: null, data: null, mode: 'before' });
    pressMode('before');
    press();
    root.classList.remove('pr-first');
    body.hidden = bar.hidden = false;
    sales.hidden = top.hidden = rep.hidden = sum.hidden = true;
    setHash(null);
    closeSheet();
    put(gN); put(gL); put(hd);
    wrap.classList.remove('pr-wide');
    wrap.style.setProperty('--pr-w', '');
    attr(svg, 'hidden', '');
    cur = sim = null;
    drawDots();
    put(title, 'Интервью: ' + (topic ? TOPICS.find((t) => t[0] === topic)[1] : text));
    put(meta); put(legend); put(note);
    put(msg, 'Схема появится после первого ответа.');
    msg.hidden = false;
    Object.values(stat).forEach((o) => { cancelAnimationFrame(o.raf); o.val = null; put(o.num, '—'); put(o.diff); });
    buildAsm();
    root.insertBefore(ivSec, body);
    fin();
    clearTa();
    ask(r.question);
    put(ivInfo, r.budget_left_rub != null ? 'осталось на сегодня ' + rub(r.budget_left_rub) : '');
    ivSec.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  }

  function ask(q) {
    iv.q = q;
    view('ask');
    if (!q) return;
    put(ivQ, q.text);
    put(ivCnt, 'вопрос ' + q.n + ' из ' + q.max);
    enough.disabled = iv.busy || iv.count < 3;
    enoughHint.hidden = iv.count >= 3;
  }

  function heard(r) {
    const p = st.data?.process;
    const items = (r.understood || []).map((u) => {
      const m = /^([sr]\d+)\.(\w+)$/.exec(u.field) || [];
      const o = p && m[1] && findId(p.steps.concat(p.roles), m[1]);
      return (o ? (m[2] === 'wait_hours' ? 'ожидание перед «' : m[2] === 'people' ? 'людей в роли «' : '«') + o.name + '» — ' : '') +
        nv(+u.value) + ' ' + String(u.unit || '').replace('/мес', ' в месяц').replace('/ч', ' в час');
    });
    put(ivGot);
    ivGot.append(txt('q', r.answer_text || ''), h('b', { text: items.length ? 'записал: ' + items.join(', ')
      : /не\s+знаю/i.test(r.answer_text || '') ? 'понял: не знаете — остаётся допущение' : 'записал ответ, чисел в нём нет' }));
    ivGot.hidden = false;
  }

  async function answer(data) {
    const id = iv.id;
    if (iv.busy || !id) return;
    ivErr.hidden = true;
    lock(true, data instanceof FormData ? 'Распознаю и разбираю ответ' : 'Разбираю ответ');
    let r;
    try { r = await api(ivPath() + '/answers', data); } catch (e) {
      if (iv.id !== id) return;
      lock(false);
      ivFail(e);
      if (e.code === 'not_found') quit();
      return;
    }
    if (iv.id !== id) return;
    lock(false);
    iv.count++;
    clearTa();
    st.A0 = E.applyAnswers(st.A0, r.understood);
    st.A = E.applyAnswers(st.A, r.understood);
    st.ans = st.ans.concat((r.understood || []).map((u) => u.field));
    if (r.process) show({ process: r.process, improve: null, steps: r.steps }, 'draft');
    else if (st.data) { buildAsm(); recalc(); }
    heard(r);
    if (r.done || !r.question) finish(); else ask(r.question);
  }

  async function finish() {
    const id = iv.id;
    if (iv.busy || !id) return;
    stopRec(false);
    ivErr.hidden = true;
    view('build');
    put(ivQ, 'Строю схему «Было / Стало» и отчёт.');
    lock(true, 'Разбор и улучшения');
    let fe = null;
    try { await api(ivPath() + '/finish', {}); } catch (e) { fe = e; }
    const t0 = Date.now();
    try {
      for (;;) {
        await sleep(opts.poll);
        if (iv.id !== id) return;
        const r = await api(ivPath(id));
        if (iv.id !== id) return;
        if (r.status === 'done') { lock(false); showReport(r, id); return; }
        if (r.status === 'error') throw r.error || { code: 'failed' };
        if (r.status === 'asking' && fe) throw fe;
        if (Date.now() - t0 > 150000) throw { code: 'timeout' };
      }
    } catch (e) {
      if (iv.id !== id) return;
      lock(false);
      ask(iv.q);
      enough.disabled = false;
      ivFail(e);
    }
  }

  function quit() {
    stopRec(false);
    Object.assign(iv, { id: null, count: 0, q: null });
    view('start');
    root.insertBefore(ivSec, dl);
    status();
  }

  function showReport(r, id) {
    if (iv.id) quit();
    Object.assign(st, { rep: id, ans: r.answered || [], A0: E.assume(r.assumptions), edited: {} });
    st.A = E.assume(st.A0);
    press();
    root.classList.remove('pr-first');
    clearTop();
    show({ process: r.process, improve: r.improve || { changes: [] }, steps: r.steps }, 'report');
    setHash(id);
    title.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  }

  const hashId = () => /(?:^#|&)report=([\w-]{4,64})(?:&|$)/.exec(location.hash)?.[1];
  function setHash(id) {
    if (!id && !hashId() && !anchor()) return;
    try { history.replaceState(null, '', id ? '#report=' + id : location.pathname + location.search); } catch {}
  }
  async function openReport(id) {
    const token = ++request;
    if (!st.data) put(title, 'Загружаю отчёт…');
    try {
      const t0 = Date.now();
      for (;;) {
        const r = await api(ivPath(id));
        if (token !== request) return;
        if (r.status === 'done') { showReport(r, id); return; }
        if (r.status !== 'building' || Date.now() - t0 > 150000) throw { message: r.status === 'error' ? 'Отчёт по ссылке не собрался.' : 'Интервью по ссылке ещё не закончено.' };
        await sleep(opts.poll);
      }
    } catch (e) {
      if (token !== request) return;
      if (!st.data) {
        await loadExample(opts.first);
        if (!st.data || request !== token + 1) return;
      }
      put(top, e.code === 'not_found' ? 'Отчёт не найден: он старше 30 суток или ссылка неверная.' : e.message || ERR[e.code] || 'Отчёт не открылся: ' + e.code);
      top.hidden = false;
    }
  }

  let rec = null;
  let micWait = false;
  function recUi(on) {
    recBox.hidden = !on;
    ta.hidden = sendRow.hidden = on;
    mic.classList.toggle('pr-rec', on);
    attr(mic, 'aria-pressed', on);
    attr(mic, 'aria-label', on ? 'Остановить и отправить' : 'Ответить голосом');
    attr(micP, 'd', on ? 'M7 7h10v10H7z' : MIC);
  }
  function stopRec(go) { if (rec && rec.mr.state !== 'inactive') { rec.go = go; rec.mr.stop(); } }
  function micOff() {
    micOk = false;
    mic.hidden = true;
    ivFail({ message: 'Микрофон недоступен — ответьте текстом.' });
  }
  async function micTap() {
    if (rec) { stopRec(true); return; }
    if (iv.busy || !iv.id || micWait) return;
    ivErr.hidden = true;
    let stream;
    micWait = true;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { micOff(); return; } finally { micWait = false; }
    const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t));
    const r = { chunks: [], t0: Date.now() };
    try { r.mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch (e) { stream.getTracks().forEach((t) => t.stop()); micOff(); return; }
    rec = r;
    r.mr.ondataavailable = (e) => { if (e.data?.size) r.chunks.push(e.data); };
    r.mr.onstop = () => {
      clearInterval(r.tick);
      cancelAnimationFrame(r.raf);
      stream.getTracks().forEach((t) => t.stop());
      r.ac?.close();
      rec = null;
      recUi(false);
      if (!r.go || !iv.id) return;
      const t = r.mr.mimeType || type || 'audio/webm';
      const blob = new Blob(r.chunks, { type: t });
      if (blob.size > 600 * 1024) { ivFail({ message: 'Запись слишком длинная — ответьте короче.' }); return; }
      const fd = new FormData();
      fd.append('audio', blob, 'answer.' + (/ogg/.test(t) ? 'ogg' : /mp4|aac/.test(t) ? 'mp4' : 'webm'));
      answer(fd);
    };
    r.mr.start(500);
    recUi(true);
    const paint = () => {
      const t = (Date.now() - r.t0) / 1000;
      put(recT, 'запись 0:' + String(Math.min(MAX_REC_S, Math.floor(t))).padStart(2, '0') + ' из 0:' + MAX_REC_S + ' · тап — отправить');
      if (t >= MAX_REC_S) stopRec(true);
    };
    paint();
    r.tick = setInterval(paint, 250);
    try {
      r.ac = new (window.AudioContext || window.webkitAudioContext)();
      const an = r.ac.createAnalyser();
      r.ac.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const loop = () => {
        an.getByteTimeDomainData(buf);
        let m = 0;
        for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i] - 128));
        lvI.style.transform = 'scaleX(' + Math.min(1, m / 48).toFixed(2) + ')';
        r.raf = requestAnimationFrame(loop);
      };
      loop();
    } catch {}
  }

  function download(m) {
    if (!st.data) return;
    const p = m === 'before' ? base() : E.after(base(), st.data.improve, st.over, st.A);
    const blob = new Blob([E.toBpmn(p, { mode: m === 'before' ? 'было' : 'стало' })], { type: 'application/xml' });
    const a = h('a', { href: URL.createObjectURL(blob), download: (st.name || 'process') + (m === 'before' ? '-bylo' : '-stalo') + '.bpmn' });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  view('start');
  buildAsm();
  status();
  on(window, 'hashchange', () => {
    const id = hashId();
    if (id && id !== st.rep) openReport(id);
    else if (anchor() && !iv.id) {
      if (st.name !== 'sales') return loadExample('sales');
      request++;
      if (!body.hidden) clearTop();
      press('sales');
      scrollSales();
    }
  });
  if (hashId()) openReport(hashId()); else loadExample(anchor() ? 'sales' : opts.first);
  return { load: loadExample, setMode, state: st, iv };
}

window.PrProcess = { mount };
})();
