'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { page, until } = require('./fakedom.js');

const legacy = { live: true, budget_rub: 15, spent_rub: 0, run_worst_rub: 1.95, runs_running: 0,
  interview_worst_rub: 12.70, interviews_running: 0 };
const online = { ...legacy, interview_live: true };
const start = () => Response.json(require('./fixtures/interview-start.json'), { status: 201 });
const firstAnswer = () => Response.json(require('./fixtures/interview-answers.json')[0]);

function widget(check, post = start, AbortSignal) {
  const checks = [], events = [], posts = [];
  const P = page({ AbortSignal, opts: { onStatus: (active) => events.push(active) }, async fetch(url, init) {
    if (url.startsWith('fixtures/')) return Response.json(require('./' + url));
    if (url === '/api/process/status') {
      checks.push(init);
      return check(checks.length, init);
    }
    posts.push({ url, init });
    return post(posts.length);
  } });
  const field = P.$('.pr-iv textarea');
  const topics = P.$$('.pr-topics button');
  const send = P.$('.pr-iv .pr-btn');
  const enter = (extra) => field.fire('keydown', { key: 'Enter', ...extra });
  const refocus = () => {
    P.$('.pr-ex button').focus();
    assert.notEqual(P.doc.activeElement, field);
    field.focus();
    assert.equal(P.doc.activeElement, field);
  };
  const blocked = ({ keyboard = true } = {}) => {
    assert.ok([send, ...topics].every((b) => b.disabled));
    assert.equal(field.disabled, false);
    const n = posts.length;
    if (keyboard) enter();
    send.fire('click');
    topics[0].fire('click');
    assert.equal(posts.length, n);
  };
  field.value = 'Заказы';
  return { ...P, checks, events, posts, field, topics, send, enter, blocked, refocus };
}

test('До первого статуса нет старта. Фокус не дублирует запрос, после ответа Enter действует один раз', async () => {
  const pending = Promise.withResolvers();
  const p = widget(() => pending.promise, (n) => n === 1 ? start() : firstAnswer());
  p.field.focus();
  p.blocked();
  p.refocus();
  await until(() => p.api.state.name === 'sales');
  assert.equal(p.checks.length, 1);
  assert.equal(p.checks[0].cache, 'no-store');
  assert.deepEqual(p.events, []);
  assert.match(p.$('.pr-iv').shown, /Проверяю бюджет/);
  pending.resolve(Response.json(online));
  await until(() => p.events.length);
  assert.deepEqual(p.events, [true]);
  assert.equal(p.doc.activeElement, p.field);
  assert.equal(p.field.getAttribute('aria-labelledby'), p.$('.pr-ask').getAttribute('id'));
  assert.equal(p.field.getAttribute('aria-describedby'), p.$$('.pr-iv .pr-small').at(-1).getAttribute('id'));
  assert.equal(p.field.value, 'Заказы');
  assert.ok([p.send, ...p.topics].every((b) => !b.disabled));
  p.enter({ shiftKey: true });
  p.enter({ isComposing: true });
  assert.equal(p.posts.length, 0);
  p.enter();
  p.enter();
  assert.equal(p.posts.length, 1);
  assert.equal(p.posts[0].url, '/api/process/interviews');
  assert.deepEqual(JSON.parse(p.posts[0].init.body), { topic: null, text: 'Заказы' });
  await until(() => p.api.iv.id);
  p.refocus();
  p.topics[0].fire('click');
  assert.equal(p.checks.length, 1);
  p.field.value = 'Приходят на почту';
  p.enter();
  await until(() => p.api.iv.count === 1);
  assert.equal(p.posts.length, 2);
  assert.match(p.posts[1].url, /\/answers$/);
  assert.equal(p.posts[1].init.signal, undefined);
});

test('Старт требует явного разрешения и достоверного бюджета. Записи доступны и без статуса', async () => {
  for (const [body, active] of [
    [{}, false], [{ live: true }, false], [{ ...online, live: false }, false],
    [{ ...online, live: 'true' }, false], [{ ...online, interview_live: null }, false],
    [{ ...online, interview_live: 'true' }, false], [{ ...legacy, spent_rub: '0' }, false],
    [{ ...online, spent_rub: -1 }, false], [{ ...online, budget_rub: null }, false],
    [{ ...legacy, interview_worst_rub: 0 }, false], [{ ...online, spent_rub: 10 }, false],
    [{ ...legacy, spent_rub: 10 }, false], [{ ...legacy, spent_rub: 2.30 }, false],
    [{ ...legacy, spent_rub: 2.29 }, true], [{ ...legacy, spent_rub: 2.31 }, false],
    [{ ...legacy, spent_rub: 4.94, interview_worst_rub: 10.05 }, true],
    [{ ...online, spent_rub: 2.30, interview_live: false }, false],
    [{ ...online, spent_rub: 2.30 }, true],
  ]) {
    const p = widget(() => Response.json(body));
    await until(() => p.events.length && p.api.state.name === 'sales');
    assert.deepEqual(p.events, [active], JSON.stringify(body));
    assert.equal(p.send.disabled, !active);
    if (!active) p.blocked({ keyboard: false });
    if (body.spent_rub === 10) assert.match(p.$('.pr-iv').shown, /Не хватает бюджета на интервью/);
  }
});

test('HTTP 503 с незавершённым телом освобождается даже при ошибке cancel', async () => {
  let cancelled = 0;
  const p = widget(() => new Response(new ReadableStream({
    cancel() { cancelled++; return Promise.reject(new Error('cancel')); },
  }), { status: 503 }));
  await until(() => p.events.length);
  assert.equal(cancelled, 1);
  assert.deepEqual(p.events, [false]);
  assert.match(p.$('.pr-iv').shown, /Сервис недоступен/);
  p.blocked({ keyboard: false });
});

test('После временного сбоя Enter в том же поле повторяет только GET, без отложенной отправки', async () => {
  const pending = Promise.withResolvers();
  const p = widget((n) => n === 1 ? new Response('', { status: 503 }) : pending.promise);
  p.field.focus();
  await until(() => p.events.length === 1);
  p.field.focus(); // В активном поле браузер не генерирует второе событие focus.
  assert.equal(p.doc.activeElement, p.field);
  assert.match(p.$('.pr-iv').shown, /Enter — проверить ещё раз/);
  p.enter({ shiftKey: true });
  p.enter({ isComposing: true });
  p.enter({ repeat: true });
  assert.equal(p.checks.length, 1);
  p.enter();
  p.enter();
  p.blocked();
  assert.equal(p.checks.length, 2);
  assert.equal(p.posts.length, 0);
  assert.match(p.$('.pr-iv').shown, /Проверяю бюджет/);
  pending.resolve(Response.json(online));
  await until(() => !p.send.disabled);
  assert.deepEqual(p.events, [false, true]);
  assert.equal(p.doc.activeElement, p.field);
  assert.equal(p.field.value, 'Заказы');
  p.enter({ repeat: true });
  assert.equal(p.posts.length, 0);
  p.enter();
  await until(() => p.api.iv.id);
  assert.equal(p.posts.length, 1);
  assert.deepEqual(JSON.parse(p.posts[0].init.body), { topic: null, text: 'Заказы' });
});

test('При выключенном режиме или нехватке денег Enter не запускает новые запросы', async () => {
  for (const reason of [{ live: false }, { ...online, interview_live: false, spent_rub: 10 }]) {
    const p = widget(() => Response.json(reason));
    p.field.focus();
    await until(() => p.events.length === 1);
    assert.doesNotMatch(p.$('.pr-iv').shown, /Enter/);
    p.enter();
    p.enter();
    p.blocked();
    assert.equal(p.checks.length, 1);
    assert.equal(p.posts.length, 0);
  }
});

test('Таймаут, ошибка сети и повреждённый JSON. Повторный фокус восстанавливает старт без отправки текста', async () => {
  const pending = Promise.withResolvers();
  let timeout;
  const p = widget((n, { signal }) => {
    if (n === 1) return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    if (n === 2) throw new Error('network');
    if (n === 3) return new Response('{');
    if (n === 4) return Response.json(online, { status: 202 });
    return pending.promise;
  }, start, { timeout(ms) { timeout = ms; return AbortSignal.timeout(5); } });
  for (let i = 1; i <= 4; i++) {
    await until(() => p.events.length === i);
    assert.equal(p.events.at(-1), false);
    p.blocked({ keyboard: false });
    p.refocus();
  }
  assert.equal(timeout, 10000);
  p.refocus();
  p.blocked();
  assert.equal(p.checks.length, 5);
  pending.resolve(Response.json(online));
  await until(() => !p.send.disabled);
  assert.deepEqual(p.events, [false, false, false, false, true]);
  assert.equal(p.field.value, 'Заказы');
  assert.equal(p.posts.length, 0);
  p.topics[0].click();
  await until(() => p.api.iv.id);
  assert.equal(p.posts.length, 1);
});

test('Сервер отклонил старт. До повторного статуса и после отказа POST заблокирован', async () => {
  const pending = Promise.withResolvers();
  const p = widget((n) => n === 2 ? pending.promise : Response.json(online),
    (n) => n === 1 ? Response.json({ code: 'budget_exhausted', message: 'Бюджет исчерпан.' }, { status: 503 }) : start());
  await until(() => !p.send.disabled);
  p.enter();
  await until(() => p.checks.length === 2);
  p.blocked();
  assert.match(p.$('.pr-iv .pr-err').shown, /Бюджет исчерпан/);
  pending.resolve(Response.json({ ...online, spent_rub: 10, interview_live: false }));
  await until(() => p.events.length === 2);
  p.blocked();
  assert.match(p.$('.pr-iv').shown, /Не хватает бюджета/);
  p.refocus();
  await until(() => p.events.length === 3);
  assert.deepEqual(p.events, [true, false, true]);
  assert.equal(p.$('.pr-iv .pr-err').hidden, true);
  assert.equal(p.posts.length, 1);
  p.enter();
  await until(() => p.api.iv.id);
  assert.equal(p.posts.length, 2);
});

test('После выхода из интервью старый ответ не разблокирует старт поверх нового статуса', async () => {
  const pending = Promise.withResolvers();
  const p = widget((n) => Response.json({ ...online, live: n === 1, interview_live: n === 1 }),
    (n) => n === 1 ? start() : pending.promise);
  await until(() => !p.send.disabled);
  p.enter();
  await until(() => p.api.iv.id);
  p.field.value = 'На почту';
  p.enter();
  assert.ok(p.api.iv.busy);
  p.$$('.pr-ex button')[1].click();
  await until(() => p.events.length === 2 && p.api.state.name === 'invoice');
  assert.deepEqual(p.events, [true, false]);
  p.blocked();
  pending.resolve(firstAnswer());
  await new Promise((resolve) => setImmediate(resolve));
  p.blocked();
  assert.equal(p.api.iv.id, null);
  assert.equal(p.api.state.name, 'invoice');
  assert.match(p.$('.pr-iv').shown, /Живой режим выключен/);
});
