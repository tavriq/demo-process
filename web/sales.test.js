'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('./engine.js');
const { page, until } = require('./fakedom.js');
const sales = require('../app/recorded/sales.json');

test('Продажа оборудования: эффект одного шага при разных объёмах', () => {
  const report = (perMonth, minutes = 15) => E.report(sales.process, sales.improve, {}, { perMonth, minutes: { s6: minutes }, rate: 0 });
  for (const [volume, minutes, before, estimate, proposal, invoice] of [
    [80, 15, null, '9.16', '9.20', '9.27'],
    [100, 15, '18.10', '16.97', '9.63', '9.75'],
    [100, 10, '11.19', null, '9.63', '9.56'],
    [120, 15, 'Infinity', 'Infinity', '12.10', '13.11'],
  ]) {
    const r = report(volume, minutes);
    const option = (id) => r.options.find((x) => x.id === id);
    assert.equal(r.options.length, 5);
    if (before) assert.equal(r.before.days.toFixed(2), before);
    if (estimate) assert.equal(option('s4').days.toFixed(2), estimate);
    assert.equal(option('s6').days.toFixed(2), proposal);
    assert.equal(option('s11').days.toFixed(2), invoice);
    if (volume === 100) assert.equal(option('s4').hours.toFixed(2), '83.33');
  }
  assert.ok(report(0).options.every((x) => x.hours === 0));
  assert.equal(report(100, 0).options.find((x) => x.id === 's6').hours, 0);
});

test('#sales без интервью, выбор цели, близкие сроки, сброс и другие записи', async () => {
  const P = page({ hash: '#sales', opts: { first: 'invoice' }, fetch: async (url) =>
    new Response(JSON.stringify(url.startsWith('fixtures/') ? require('../app/recorded/' + url.slice(9)) : { live: false })) });
  await until(() => P.api.state.name === 'sales');
  const box = P.$('.pr-goal').parentNode;
  const change = (i, v) => enter(P.$$('.pr-pair input')[i], v);
  const first = () => P.$$('.pr-options tr')[2].children[0].textContent;
  assert.equal(first(), 'КП');
  assert.equal(P.$$('table.pr-options th[scope="col"]').length, 3);
  assert.equal(P.$$('table.pr-options th[scope="row"]').length, 6);
  assert.match(box.textContent, /КП даёт кратчайший срок/);
  P.$$('.pr-goal button')[1].click();
  assert.equal(first(), 'Смета');
  assert.match(box.textContent, /Смета сокращает нагрузку/);
  change(0, 120);
  assert.match(box.textContent, /очередь ↑/);
  P.$$('.pr-goal button')[0].click();
  assert.equal(first(), 'КП');
  change(0, 80);
  assert.match(box.textContent, /0,1 дня/);
  assert.ok(!P.$('.pr-pick'));
  change(0, 100);
  change(1, 10);
  assert.equal(first(), 'Счёт');
  assert.match(box.textContent, /ваша правка/);
  change(0, 0);
  assert.ok(!P.$('.pr-options'));
  change(0, 200);
  assert.match(box.textContent, /растёт во всех/);
  P.$$('button').find((b) => b.textContent === 'Сбросить допущения').click();
  assert.equal(first(), 'КП');
  assert.equal(P.api.state.A.perMonth, 100);
  assert.equal(P.api.state.mins.s6, undefined);
  for (const name of ['invoice', 'returns', 'onboarding']) {
    await P.api.load(name);
    assert.equal(P.api.state.name, name);
    assert.ok(box.hidden);
  }
});

const recorded = async (url) => new Response(JSON.stringify(url.startsWith('fixtures/')
  ? require('../app/recorded/' + url.slice(9))
  : url.endsWith('/dev-sales') ? require('./fixtures/interview-done.json') : { live: false }));

function enter(input, value) {
  input.value = String(value);
  input.fire('input');
  input.fire('change');
}

test('50 минут на КП: одинаковые часы, разные очереди', async () => {
  const P = page({ fetch: recorded });
  await until(() => P.api.state.name === 'sales');
  P.$$('.pr-goal button')[1].click();
  const kp = P.$$('.pr-pair input')[1];
  for (const minutes of [50, 49.999]) {
    enter(kp, minutes);
    const text = P.$('.pr-goal').parentNode.textContent;
    assert.match(text, /одинаков/i);
    assert.match(text, /Очередь растёт/);
    assert.match(text, /Смета83,33очередь ↑/);
    assert.match(text, /КП83,33\d+,\d+/);
    assert.ok(!P.$('.pr-pick'));
  }
});

test('Одинаковые границы для минут КП в карточке и в сравнении', async () => {
  const P = page({ fetch: recorded });
  await until(() => P.api.state.name === 'sales');
  P.$('.pr-node[data-id="s6"]').fire('click');
  for (const inp of [P.$('.pr-mf input'), P.$$('.pr-pair input')[1]]) {
    enter(inp, 960);
    assert.equal(P.api.state.mins.s6, 960);
    enter(inp, 999);
    assert.equal(P.api.state.mins.s6, 960);
    assert.equal(+inp.value, 960);
    enter(inp, 0);
    assert.equal(P.api.state.mins.s6, 0);
  }
});

test('Объём до 100 000 в допущениях и сравнении, никакого переполнения', async () => {
  const P = page({ fetch: recorded });
  await until(() => P.api.state.name === 'sales');
  for (const inp of [P.$('.pr-fields input'), P.$('.pr-pair input')]) {
    enter(inp, 100000);
    assert.equal(P.api.state.A.perMonth, 100000);
    for (const v of ['1e307', 100001, -1, '']) {
      enter(inp, v);
      assert.equal(P.api.state.A.perMonth, 100000);
      assert.equal(+inp.value, 100000);
      assert.doesNotMatch(P.root.textContent, /NaN|∞%/);
    }
    enter(inp, 100);
  }
});

test('Переход из отчёта сохраняет #sales и прокручивает к сравнению', async () => {
  const P = page({ hash: '#report=dev-sales', fetch: recorded });
  await until(() => P.api.state.rep);
  let scrolled = false;
  P.$('.pr-goal').parentNode.scrollIntoView = () => { scrolled = true; };
  P.win.location.hash = '#sales';
  P.win.listeners.hashchange.forEach((f) => f());
  await until(() => P.api.state.name === 'sales');
  assert.equal(P.win.location.hash, '#sales');
  assert.ok(scrolled);
});

test('Запоздалый ответ и ошибка sales не меняют выбранный invoice', async () => {
  for (const ok of [true, false]) {
    let release;
    const P = page({ fetch: (url) => url.endsWith('/sales.json')
      ? new Promise((resolve) => { release = () => resolve(ok ? recorded(url) : new Response('', { status: 503 })); })
      : recorded(url) });
    await P.api.load('invoice');
    release();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(P.api.state.name, 'invoice');
    assert.equal(P.$$('.pr-ex button')[1].getAttribute('aria-pressed'), 'true');
    assert.ok(P.$('.pr-msg').hidden);
  }
});

test('Поцифровой ввод сверх лимита возвращает значение до правки и показывает причину', async () => {
  const P = page({ fetch: recorded });
  await until(() => P.api.state.name === 'sales');
  function type(inp, digits, previous, max) {
    inp.value = '';
    for (const digit of digits) {
      inp.value += digit;
      inp.fire('input');
    }
    inp.fire('change');
    assert.equal(+inp.value, previous);
    assert.match(inp.parentNode.textContent, new RegExp('0–' + max));
  }
  P.$('.pr-node[data-id="s6"]').fire('click');
  const step = P.$('.pr-mf input');
  type(step, '999', 15, 960);
  assert.equal(P.api.state.mins.s6, undefined);
  enter(step, 10);
  type(step, '999', 10, 960);
  assert.equal(P.api.state.mins.s6, 10);
  type(P.$('.pr-fields input'), '100001', 100, 100000);
  assert.equal(P.api.state.A.perMonth, 100);
  assert.ok(!P.api.state.edited.perMonth);
  type(P.$('.pr-pair input'), '100001', 100, 100000);
  type(P.$$('.pr-pair input')[1], '999', 10, 960);
  P.$$('button').find((b) => b.textContent === 'Сбросить допущения').click();
  assert.equal(P.api.state.mins.s6, undefined);
  assert.equal(P.api.state.A.perMonth, 100);
  assert.doesNotMatch(P.$('.pr-pair').textContent, /0–/);
});
