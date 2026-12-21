'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { page, until } = require('./fakedom.js');
const interview = require('./fixtures/interview-done.json');

// Оставляем из интервью только подготовку КП. При нулевом потоке нет очереди,
// поэтому срок одной заявки равен времени шага, после автоматизации — его десятой части.
async function report(minutes, perMonth = 0, opts = {}) {
  const { process, improve } = interview;
  const step = (id) => process.steps.find((s) => s.id === id);
  const steps = [{ ...step('s1'), next: ['s6'] }, { ...step('s6'), minutes, next: ['s9'] }, step('s9')];
  const data = {
    status: interview.status,
    process: { ...process, steps },
    improve: { changes: improve.changes.filter((c) => c.step === 's6') },
    assumptions: { perMonth, handoffH: 0, dayH: 8, hoursPerPerson: 120, autoFactor: 0.1 },
  };
  const P = page({ hash: '#report=short', opts, fetch: async (url) =>
    new Response(JSON.stringify(url.endsWith('/interviews/short') ? data : { live: false })) });
  await until(() => !P.$('.pr-rep').hidden);
  const card = P.$$('.pr-stat').find((el) => el.querySelector('.pr-unit').shown.includes('на заявку'));
  return {
    P,
    row: () => P.$('.pr-cmp').children.slice(-2).map((el) => el.shown),
    value: () => card.querySelector('.pr-num').shown,
    diff: () => card.querySelector('.pr-diff').shown,
    after: () => P.$$('.pr-seg button').find((b) => b.shown === 'Стало').click(),
  };
}

function setDay(P, hours) {
  const field = P.$$('.pr-fields input').find((i) => i.getAttribute('aria-label') === 'рабочий день, ч');
  field.value = String(hours);
  field.fire('input');
  field.fire('change');
}

test('23 минуты в таблице, карточке и рекомендации, сокращение на 21 минуту', async () => {
  const { P, row, value, after, diff } = await report(23);
  assert.deepEqual(row(), ['23 мин', '2 мин']);
  assert.equal(value(), '23 мин');
  assert.match(P.$('.pr-rep').shown, /23 мин → 2 мин/);
  after();
  assert.equal(value(), '2 мин');
  assert.equal(diff(), '−21 мин');
});

test('45 минут остаются минутами и при восьмичасовом, и при шестичасовом дне', async () => {
  const { P, row, value } = await report(45);
  for (const hours of [8, 6]) {
    setDay(P, hours);
    assert.equal(row()[0], '45 мин');
    assert.equal(value(), '45 мин');
  }
});

test('шесть часов дают полный шестичасовой день и три четверти восьмичасового', async () => {
  const { P, row, value } = await report(360);
  assert.match(row()[0], /^0,8 .*дн/);
  assert.match(value(), /^0,8 .*дн/);
  setDay(P, 6);
  assert.match(row()[0], /^1,0 .*дн/);
  assert.match(value(), /^1,0 .*дн/);
});

test('после автоматизации четыре десятых минуты остаются отличимыми от нуля', async () => {
  const { row, value, after } = await report(4);
  assert.equal(row()[1], '< 1 мин');
  after();
  assert.equal(value(), '< 1 мин');
});

test('на последнем кадре перехода с 10 минут на 1 карточка совпадает с таблицей', async () => {
  const { P, row, value, after } = await report(10, 0, { motion: true });
  const frames = [];
  P.win.performance = { now: () => 0 };
  P.win.requestAnimationFrame = (callback) => frames.push(callback);
  after();
  assert.equal(value(), '10 мин');
  assert.equal(row()[1], '1 мин');
  // Заканчиваем переход одним кадром. Схема запрашивает следующий кадр непрерывно.
  frames.splice(0).forEach((callback) => callback(1000));
  assert.equal(value(), row()[1]);
});

test('при нулевой длительности срок равен нулю и автоматизация его не меняет', async () => {
  const { row, value, after, diff } = await report(0);
  assert.deepEqual(row(), ['0 мин', '0 мин']);
  after();
  assert.equal(value(), '0 мин');
  assert.equal(diff(), 'без изменений');
});

test('при загрузке 87,5% заявка ждёт 21 минуту', async () => {
  const { P } = await report(3, 2100);
  assert.match(P.$('.pr-ql').shown, /ждут 21 мин$/);
});

test('при загрузке 100% очередь растёт, после автоматизации прежний срок указан в днях', async () => {
  const { P, row, value, after, diff } = await report(3, 2400);
  assert.match(row()[0], /^> 20 .*дн/);
  assert.match(value(), /^> 20 .*дн/);
  assert.match(P.$('.pr-ql').shown, /очередь растёт.*ждут > 20 .*дн/);
  after();
  assert.equal(value(), '< 1 мин');
  assert.match(diff(), /^было > 20 (?:раб\. )?дн\.?$/);
});
