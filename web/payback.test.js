'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('./engine.js');
const { page, until } = require('./fakedom.js');
const sales = require('../app/recorded/sales.json');

const hours = (id) => E.report(sales.process, sales.improve).options.find((r) => r.id === id).hours;

test('Часы из движка до округления, копейки и первый полный месяц возврата', () => {
  const h = hours('s6');
  const calc = (cost) => E.payback(h, 800, 50, cost, 2000);
  assert.deepEqual(calc(48000), { net: 8000, year: 48000, months: 6 });
  assert.equal(calc(47999.99).months, 6);
  assert.equal(calc(48000.01).months, 7);
  assert.equal(calc(96000).year, 0);
  assert.equal(calc(96000.01).year, -0.01);
  assert.equal(calc(0).months, 0);
  // 83 1/3 ч дают 31 333,33 ₽, с округлёнными 83,33 ч получилось бы 31 332 ₽.
  assert.deepEqual(E.payback(hours('s4'), 800, 50, 48000, 2000), { net: 31333.33, year: 327999.96, months: 2 });
  assert.equal(E.payback(h, .01, 50, 0, 0).net, .13);
  assert.equal(E.payback(h, .01, 49.99, 0, 0).net, .12);
});

test('Нули, полная экономия, нулевой эффект и недостижимая окупаемость', () => {
  for (const params of [[0, 800, 50], [25, 0, 50], [25, 800, 0]]) {
    assert.deepEqual(E.payback(...params, 48000, 2000), { net: -2000, year: -72000, months: null });
  }
  assert.deepEqual(E.payback(25, 800, 100, 16000, 0), { net: 20000, year: 224000, months: 1 });
  assert.deepEqual(E.payback(25, 800, 10, 48000, 2000), { net: 0, year: -48000, months: null });
  assert.deepEqual(E.payback(0, 0, 0, 0, 0), { net: 0, year: 0, months: null });
  assert.deepEqual(E.payback(1, .01, 100, 10000000, 0), { net: .01, year: -9999999.88, months: 1000000000 });
  for (const param of [-1, NaN, Infinity, 1e307]) assert.equal(E.payback(param, 800, 50, 48000, 2000), undefined);
  assert.equal(E.payback(25, 800, 100.01, 0, 0), undefined);
});

const details = 'details[id="payback"]';
const result = details + ' [role="status"]';

function edit(field, value) {
  field.value = String(value);
  field.fire('input');
  field.fire('change');
}

async function example(hash = '#payback') {
  const log = [];
  const P = page({ hash, opts: { first: 'invoice' }, fetch: async (url) => {
    log.push(url);
    return new Response(JSON.stringify(url.startsWith('fixtures/')
      ? require('../app/recorded/' + url.slice(9)) : { live: false }));
  } });
  await until(() => P.api.state.name === 'sales');
  const prices = () => P.$$(result + ' strong').map((n) => n.textContent.replace(/\s/g, ' '));
  const field = (name) => P.$(details + ' [name="' + name + '"]');
  const set = (name, value) => edit(field(name), value);
  const jump = (hash) => {
    P.win.location.hash = hash;
    P.win.listeners.hashchange.forEach((f) => f());
  };
  return { ...P, log, prices, field, set, jump };
}

test('#payback выбирает продажи и все пять шагов. Пересортировка не меняет выбор и не вызывает API', async () => {
  const p = await example();
  assert.ok(p.$(details).open);
  assert.equal(p.win.location.hash, '#payback');
  assert.equal(p.field('step').value, 's6');
  assert.deepEqual(p.prices(), ['8 000 ₽', '6 мес.', '48 000 ₽']);
  const names = p.$$(details + ' option').map((o) => o.value);
  assert.deepEqual(names, ['s2', 's4', 's5', 's6', 's11']);
  const requests = p.log.length;
  for (const [i, id] of names.entries()) {
    p.set('step', id);
    assert.equal(p.prices()[0], ['4 666,67 ₽', '31 333,33 ₽', '2 166,67 ₽', '8 000 ₽', '7 000 ₽'][i]);
    p.$$('.pr-goal button')[i % 2].click();
    assert.equal(p.field('step').value, id);
  }
  p.set('step', 's4');
  p.set('share', 100);
  p.api.setMode('after');
  assert.equal(p.field('step').value, 's4');
  assert.equal(p.prices()[0], '64 666,67 ₽');
  assert.equal(p.log.length, requests);
});

test('Рост очереди до и после изменения, нулевой объём и восстановление', async () => {
  const p = await example();
  const volume = p.$('.pr-pair input');
  edit(volume, 120);
  assert.match(p.$(result).textContent, /Сейчас очередь растёт/);
  assert.deepEqual(p.prices(), []);
  p.set('step', 's4');
  assert.match(p.$(result).textContent, /продолжит расти/);
  edit(volume, 100000);
  assert.deepEqual(p.prices(), []);
  edit(volume, 0);
  assert.deepEqual(p.prices(), ['-2 000 ₽', 'Не окупится', '-72 000 ₽']);
  edit(volume, 100);
  assert.equal(p.prices()[0], '31 333,33 ₽');
  p.set('step', 's6');
  edit(p.$$('.pr-pair input')[1], 0);
  assert.equal(p.prices()[0], '-2 000 ₽');
  p.set('monthly', 0);
  assert.equal(p.prices()[1], 'Не окупится');
  p.set('setup', 0);
  assert.equal(p.prices()[1], 'В ноль');
  edit(p.$$('.pr-pair input')[1], 10);
  assert.equal(p.prices()[1], 'Сразу');
});

test('Ошибки не оставляют на экране старый расчёт. Ввод и сброс восстанавливают результат', async () => {
  const p = await example();
  for (const [name, good, large] of [['rate', 800, 10000001], ['share', 50, 100.01], ['setup', 48000, 10000001], ['monthly', 2000, 10000001]]) {
    for (const bad of ['', -1, 0.001, '1e307', 'NaN', large]) {
      p.set(name, bad);
      assert.equal(p.field(name).getAttribute('aria-invalid'), 'true');
      assert.ok(p.$(details + ' .pr-range'));
      assert.deepEqual(p.prices(), []);
      assert.doesNotMatch(p.$(result).textContent, /NaN|∞|Infinity/);
      p.set(name, good);
      assert.equal(p.field(name).getAttribute('aria-invalid'), 'false');
      assert.equal(p.$(details + ' .pr-range'), null);
      assert.equal(p.prices()[1], '6 мес.');
    }
  }
  p.set('rate', '');
  p.set('share', 0);
  p.$$('button').find((b) => b.textContent === 'Сбросить допущения').click();
  assert.deepEqual(p.prices(), ['8 000 ₽', '6 мес.', '48 000 ₽']);
});

test('#sales и #payback сохраняют правки. Другой пример скрывает расчёт', async () => {
  const p = await example('#sales');
  assert.ok(!p.$(details).open);
  edit(p.$$('.pr-pair input')[1], 10);
  let scrolled = false;
  p.$(details).scrollIntoView = () => { scrolled = true; };
  p.jump('#payback');
  assert.ok(scrolled && p.$(details).open);
  assert.equal(p.prices()[0], '4 666,67 ₽');
  p.jump('#sales');
  assert.equal(p.api.state.mins.s6, 10);
  p.jump('#payback');
  await p.api.load('invoice');
  assert.equal(p.win.location.hash, '');
  assert.ok(p.$('section[id="sales"]').hidden);
  p.jump('#payback');
  await until(() => p.api.state.name === 'sales');
  assert.equal(p.prices()[1], '6 мес.');
});

test('Денежный расчёт выключается в точке полной загрузки и восстанавливается ниже неё', async () => {
  const p = await example();
  const kp = p.$$('.pr-pair input')[1];
  for (const minutes of [16.24, 16.25, 16.26, 16.24]) {
    const b = E.calc(E.withAnswers(sales.process, { minutes: { s6: minutes } }));
    const over = minutes >= 16.25;
    assert.equal(b.over, over);
    assert.equal(b.roles.r2.level, over ? 'over' : 'hot');
    assert.equal(b.roles.r2.wq === Infinity, over);
    assert.equal(b.days === Infinity, over);
    if (minutes === 16.25) assert.equal(b.roles.r2.rho, 1);
    edit(kp, minutes);
    if (over) {
      assert.deepEqual(p.prices(), []);
      assert.match(p.$(result).textContent, /Сейчас очередь растёт/);
      assert.match(p.$$('.pr-options tr')[1].textContent, /очередь ↑/);
    } else {
      assert.deepEqual(p.prices(), ['8 826,67 ₽', '6 мес.', '57 920,04 ₽']);
    }
  }
});

test('Ожидание при загрузке ниже 100% и рост очереди при полной загрузке', async () => {
  const p = await example();
  const salesBox = p.$('.pr-goal').parentNode;
  assert.match(salesBox.textContent, /В таблице сравниваем время/);
  assert.doesNotMatch(salesBox.textContent, /без затрат на внедрение/);
  const kp = p.$$('.pr-pair input')[1];
  for (const [minutes, brief, precise] of [
    [15, '98%', '98,26%'],
    [15.88, '99%', '99,49%'],
    [15.89, '>99%', '99,50%'],
    [16.2428, '>99%', '99,99%'],
    [16.247, '>99%', '>99%'],
    [16.25, '100%', '100,00%'],
    [16.26, '100%', '100,01%'],
  ]) {
    edit(kp, minutes);
    const over = minutes >= 16.25;
    const note = p.$('.pr-note').textContent;
    assert.ok(p.$('.pr-legend').textContent.includes('Менеджер' + brief));
    assert.ok(note.includes('загрузка ' + brief));
    assert.ok(salesBox.textContent.includes('загружен на ' + precise));
    assert.match(note, over ? /очередь растёт/ : /заявки ждут/);
    assert.equal(p.prices().length, over ? 0 : 3);
  }
});

test('Округление загрузки в отчёте не выдаёт ожидание за перегрузку', async () => {
  const done = require('./fixtures/interview-done.json');
  for (const perMonth of [127.9, 128]) {
    const report = { ...done, assumptions: { ...done.assumptions, perMonth } };
    const p = page({ hash: '#report=dev-sales', fetch: async (url) =>
      new Response(JSON.stringify(url.endsWith('/dev-sales') ? report : {})) });
    await until(() => p.api.state.rep);
    const text = p.$('.pr-worst').textContent;
    assert.match(text, perMonth < 128 ? /«Инженер» >99% — заявки ждут/ : /«Инженер» 100% — не справляется/);
    assert.doesNotMatch(text, /копится очередь/);
  }
});

test('Многократная доработка сметы. Одна заявка, 40 мин × 1/(1−p)', async () => {
  const p = await example();
  const field = p.$$('.pr-fields input')[7];
  p.set('step', 's4');
  edit(p.$('.pr-pair input'), 1);
  for (const [loopShare, net, months] of [[.95, '3 333,33 ₽', '15 мес.'], [.99, '24 666,67 ₽', '2 мес.']]) {
    const visits = E.visits(sales.process, { loopShare });
    assert.ok(Math.abs(visits.s4 - 1 / (1 - loopShare)) < 1e-10);
    assert.ok(Math.abs(visits.s6 - 1) < 1e-10);
    edit(field, loopShare);
    assert.equal(p.field('step').value, 's4');
    assert.deepEqual(p.prices().slice(0, 2), [net, months]);
  }
});

test('Доли петли и отказа в диапазоне [0, 1). Смена цели сохраняет шаг и точную цену', async () => {
  const p = await example();
  p.set('step', 's11');
  p.set('rate', '127.53');
  const inputs = p.$$('.pr-fields input');
  for (const [i, key] of [[7, 'loopShare'], [8, 'endShare']]) {
    for (const v of [0, .35, .99999]) {
      edit(inputs[i], v);
      assert.equal(p.api.state.A[key], v);
      for (const invalid of [-1, 1, 90]) {
        edit(inputs[i], invalid);
        assert.equal(p.api.state.A[key], v);
        assert.equal(+inputs[i].value, v);
        assert.match(inputs[i].parentNode.textContent, /не включая 1/);
      }
    }
    edit(inputs[i], .1);
    assert.ok(!inputs[i].parentNode.querySelector('.pr-range'));
  }
  for (const button of p.$$('.pr-goal button')) {
    button.click();
    assert.equal(p.field('step').value, 's11');
    assert.equal(+p.field('rate').value, 127.53);
  }
  for (const name of ['rate', 'monthly', 'setup']) {
    for (const v of ['1.001', '1.000000000000000001', '1e-3']) {
      p.set(name, v);
      assert.deepEqual(p.prices(), []);
      p.set(name, 100.15);
      assert.equal(p.prices().length, 3);
    }
  }
});

test('Подсветка появляется вместе с данными первого и следующего примера', async () => {
  const pending = {};
  const p = page({ hash: '#payback', fetch: (url) => {
    if (!url.endsWith('.json')) return Promise.resolve(new Response('{}'));
    return new Promise((ok) => { pending[url] = (data) => ok(new Response(JSON.stringify(data))); });
  } });
  const pressed = () => p.$$('.pr-ex button').filter((b) => b.getAttribute('aria-pressed') === 'true');
  const [active, invoice] = p.$$('.pr-ex button');
  const title = p.$('.pr-h');
  assert.equal(title.textContent, 'Загружаю пример…');
  assert.ok(!p.$('.pr-body').hidden && p.$('section[id="sales"]').hidden);
  assert.deepEqual(pressed(), []);
  pending['fixtures/sales.json'](sales);
  await until(() => p.api.state.name === 'sales');
  invoice.click();
  assert.equal(typeof pending['fixtures/invoice.json'], 'function');
  assert.deepEqual(pressed(), [active]);
  assert.equal(title.textContent, sales.process.title);
  assert.ok(p.$(details).open && !p.$('section[id="sales"]').hidden);
  assert.match(p.$(result).textContent, /8\s000 ₽/);
  const next = require('../app/recorded/invoice.json');
  pending['fixtures/invoice.json'](next);
  await until(() => p.api.state.name === 'invoice');
  assert.deepEqual(pressed(), [invoice]);
  assert.equal(title.textContent, next.process.title);
  assert.ok(p.$('section[id="sales"]').hidden);
});

test('Поздний ответ invoice не прячет #payback и не сбрасывает минуты и подсветку', async () => {
  let resolve;
  const p = page({ hash: '#sales', fetch: async (url) => {
    if (url.endsWith('invoice.json')) return new Promise((ok) => { resolve = ok; });
    return new Response(JSON.stringify(url.endsWith('sales.json') ? sales : { live: false }));
  } });
  await until(() => p.api.state.name === 'sales');
  edit(p.$$('.pr-pair input')[1], 10);
  const pending = p.api.load('invoice');
  const [active, invoice] = p.$$('.pr-ex button');
  assert.equal(active.getAttribute('aria-pressed'), 'true');
  assert.equal(invoice.getAttribute('aria-pressed'), 'false');
  assert.equal(p.$('.pr-h').textContent, sales.process.title);
  p.win.location.hash = '#payback';
  p.win.listeners.hashchange.forEach((f) => f());
  assert.ok(p.$(details).open && !p.$('section[id="sales"]').hidden);
  assert.match(p.$(result).textContent, /4\s666,67/);
  resolve(new Response(JSON.stringify(require('../app/recorded/invoice.json'))));
  await pending;
  assert.equal(p.win.location.hash, '#payback');
  assert.equal(p.api.state.name, 'sales');
  assert.equal(p.api.state.mins.s6, 10);
  assert.ok(p.$(details).open && !p.$('section[id="sales"]').hidden);
  assert.equal(active.getAttribute('aria-pressed'), 'true');
  assert.equal(invoice.getAttribute('aria-pressed'), 'false');
  assert.match(p.$(result).textContent, /4\s666,67/);
});

test('Вырожденная цепь не даёт ложного конечного числа проходов', () => {
  const cycle = { steps: [{ id: 's1', kind: 'start', next: ['s2'] }, { id: 's2', kind: 'task', next: ['s2'] }] };
  assert.throws(() => E.visits(cycle), /выход из петли/);
  assert.throws(() => E.visits(sales.process, { loopShare: 1 }), /меньше 1/);
  assert.throws(() => E.visits(sales.process, { endShare: 90 }), /меньше 1/);
});

test('Почти замкнутая петля скрывает старый ответ. Доступный выход возвращает расчёт', async () => {
  const p = await example();
  const loop = p.$$('.pr-fields input')[7];
  edit(loop, .9999999999999);
  assert.match(p.root.shown, /выход из петли/);
  assert.ok(p.$('.pr-body').hidden);
  assert.deepEqual(p.prices(), []);
  edit(loop, .2);
  assert.ok(!p.$('.pr-body').hidden);
  assert.deepEqual(p.prices(), ['8 000 ₽', '6 мес.', '48 000 ₽']);
});

test('Доли копейки не меняют срок на целый месяц и не создают доход при нулевом сальдо', async () => {
  const p = await example();
  const kp = p.$$('.pr-pair input')[1];
  edit(kp, 13.13);
  p.set('rate', 1100.29);
  p.set('share', 49.87);
  p.set('setup', 60046.26);
  // 1313 × 110029 × 4987 / 60000000 = 12007,7049999833… ₽, строго ниже полкопейки.
  assert.deepEqual(p.prices(), ['10 007,70 ₽', '7 мес.', '60 046,14 ₽']);
  p.set('monthly', 12007.70);
  assert.deepEqual(p.prices(), ['0 ₽', 'Не окупится', '-60 046,26 ₽']);
});

test('Короткий ручной шаг и ровно половина копейки. Уже автоматизированный шаг не освобождает часы людей', () => {
  const params = { perMonth: 100, rate: 900, minutes: { s6: .25 } };
  const proposal = (proc) => E.report(proc, sales.improve, {}, params).options.find((r) => r.id === 's6');
  const manual = proposal(sales.process);
  assert.equal(manual.hours, 25 / 60);
  assert.equal(manual.rub, 375);
  assert.equal(E.payback(manual.hours, 900, 50.1, 0, 0).net, 187.88);
  const automatic = proposal(E.after(sales.process, null, { s6: 'automate' }));
  assert.equal(automatic.hours, 0);
  assert.equal(automatic.rub, 0);
});

test('404 записи продаж показывает доступную ошибку, повтор открывает расчёт', async () => {
  let tries = 0;
  const p = page({ hash: '#payback', fetch: async (url) => {
    if (!url.endsWith('sales.json')) return new Response('{}');
    return ++tries === 1 ? new Response('', { status: 404 }) : new Response(JSON.stringify(sales));
  } });
  const error = p.$('.pr-err');
  let scrolled = false;
  error.scrollIntoView = () => { scrolled = true; };
  await until(() => !error.hidden);
  assert.equal(error.getAttribute('role'), 'status');
  assert.match(error.textContent, /Не удалось открыть «Заявка → КП → договор»/);
  assert.ok(scrolled && p.$('.pr-body').hidden);
  assert.doesNotMatch(p.root.textContent, /Загружаю пример/);
  const retry = error.querySelector('button');
  assert.equal(retry.textContent, 'Повторить');
  retry.click();
  await until(() => p.api.state.name === 'sales');
  assert.equal(tries, 2);
  assert.ok(error.hidden && !error.textContent);
  assert.ok(!p.$('.pr-body').hidden && p.$(details).open);
  assert.equal(p.win.location.hash, '#payback');
  assert.match(p.$(result).textContent, /8\s000 ₽/);
});

test('Ошибка другого примера сохраняет продажи, подсветку и правки. Возврат убирает ошибку', async () => {
  const p = page({ hash: '#payback', fetch: async (url) => {
    if (url.endsWith('invoice.json')) return new Response('', { status: 404 });
    return new Response(JSON.stringify(url.endsWith('sales.json') ? sales : {}));
  } });
  await until(() => p.api.state.name === 'sales');
  edit(p.$$('.pr-pair input')[1], 10);
  const [active, invoice] = p.$$('.pr-ex button');
  invoice.click();
  const error = p.$('.pr-err');
  await until(() => !error.hidden);
  assert.match(error.textContent, /Счёт поставщика/);
  assert.equal(active.getAttribute('aria-pressed'), 'true');
  assert.equal(invoice.getAttribute('aria-pressed'), 'false');
  assert.equal(p.api.state.name, 'sales');
  assert.match(p.$(result).textContent, /4\s666,67/);
  p.win.location.hash = '#payback';
  p.win.listeners.hashchange.forEach((f) => f());
  assert.ok(error.hidden && !error.textContent);
  assert.equal(p.api.state.mins.s6, 10);
  assert.ok(p.$(details).open);
});

test('Запоздалый отчёт не оставляет заголовок загрузки поверх #payback', async () => {
  let release;
  const p = page({ hash: '#sales', fetch: async (url) => {
    if (url.endsWith('xyz123')) return new Promise((ok) => { release = ok; });
    return new Response(JSON.stringify(url.endsWith('sales.json') ? sales : {}));
  } });
  await until(() => p.api.state.name === 'sales');
  const title = p.$('.pr-h').textContent;
  assert.equal(title, sales.process.title);
  for (const hash of ['#report=xyz123', '#payback']) {
    p.win.location.hash = hash;
    p.win.listeners.hashchange.forEach((f) => f());
  }
  assert.equal(p.$('.pr-h').textContent, title);
  release(new Response(JSON.stringify(require('./fixtures/interview-done.json'))));
  await new Promise((ok) => setImmediate(ok));
  assert.equal(p.$('.pr-h').textContent, title);
  assert.equal(p.api.state.name, 'sales');
  assert.ok(p.$(details).open);
});

test('При перегрузке обе подсказки ведут к объёму и минутам', async () => {
  const p = await example();
  edit(p.$('.pr-pair input'), 120);
  for (const id of ['s6', 's4']) {
    p.set('step', id);
    assert.deepEqual(p.prices(), []);
    const link = p.$(result + ' a');
    assert.match(link.textContent, /Объём и минуты/);
    assert.equal(link.getAttribute('href'), '#sales');
  }
});
