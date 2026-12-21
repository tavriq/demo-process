'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { page, until } = require('./fakedom.js');

async function example() {
  const P = page({ fetch: async (url) => new Response(JSON.stringify(
    url.startsWith('fixtures/') ? require('../app/recorded/' + url.slice(9)) : { live: false }
  )) });
  await until(() => P.api.state.name === 'sales');
  return P;
}

test('Клавиши переводят фокус между примерами, выбор сдвигает ленту к нужной кнопке', async () => {
  const P = await example();
  const bar = P.$('.pr-ex');
  const tabs = P.$$('.pr-ex button');
  let revealed;
  tabs.forEach((b, i) => {
    b.offsetLeft = 16 + i * 152;
    b.scrollIntoView = ({ inline }) => { if (inline === 'nearest') revealed = b; };
  });
  tabs[0].fire('keydown', { key: 'End' });
  assert.equal(P.doc.activeElement, tabs[3]);
  assert.equal(revealed, tabs[3]);
  tabs[3].click();
  await until(() => P.api.state.name === 'onboarding');
  assert.equal(tabs[3].getAttribute('aria-pressed'), 'true');
  assert.ok(bar.scrollLeft > 0);
  assert.match(P.$('.pr-ex-hint').shown, /4 из 4/);
  tabs[3].fire('keydown', { key: 'ArrowLeft' });
  assert.equal(P.doc.activeElement, tabs[2]);
  tabs[2].fire('keydown', { key: 'Home' });
  assert.equal(P.doc.activeElement, tabs[0]);
  assert.equal(revealed, tabs[0]);
});

test('Ошибка и запоздалый ответ не прокручивают ленту от кнопки в фокусе', async () => {
  for (const fail of [true, false]) {
    let finish;
    const P = page({ fetch: async (url) => {
      if (!url.startsWith('fixtures/')) return new Response('{"live":false}');
      const data = new Response(JSON.stringify(require('../app/recorded/' + url.slice(9))));
      if (url.endsWith('sales.json')) return data;
      return new Promise((ok) => { finish = () => ok(fail ? new Response('', { status: 404 }) : data); });
    } });
    await until(() => P.api.state.name === 'sales');
    const tabs = P.$$('.pr-ex button');
    tabs.forEach((b, i) => { b.offsetLeft = 16 + i * 152; });
    tabs[0].fire('keydown', { key: 'End' });
    tabs[3].click();
    if (!fail) tabs[3].fire('keydown', { key: 'Home' });
    finish();
    await until(() => fail ? P.root.shown.includes('Не удалось открыть') : P.api.state.name === 'onboarding');
    const focus = fail ? tabs[3] : tabs[0];
    assert.equal(P.doc.activeElement, focus);
    assert.equal(P.$('.pr-ex').scrollLeft, focus.offsetLeft - 16);
    assert.equal(tabs[fail ? 0 : 3].getAttribute('aria-pressed'), 'true');
  }
});

test('Карточка шага удерживает Tab, сохраняет фокус при пересчёте и возвращает его при закрытии', async () => {
  const P = await example();
  const sheet = P.$('.pr-sheet');
  const node = P.$('.pr-node[data-id="s6"]');
  node.fire('keydown', { key: 'Enter' });
  const close = sheet.querySelector('.pr-x');
  assert.equal(P.doc.activeElement, close);
  const tab = (shiftKey) => {
    let stopped = false;
    sheet.fire('keydown', { key: 'Tab', shiftKey, target: P.doc.activeElement, preventDefault() { stopped = true; } });
    assert.ok(stopped);
  };
  tab(true);
  assert.equal(P.doc.activeElement, sheet.querySelectorAll('.pr-seg button').filter((el) => !el.disabled).at(-1));
  tab(false);
  assert.equal(P.doc.activeElement, close);
  const keep = sheet.querySelector('.pr-seg button');
  keep.focus();
  keep.click();
  assert.equal(P.doc.activeElement, sheet.querySelector('.pr-seg button'));
  P.doc.fire('keydown', { key: 'Escape' });
  assert.ok(sheet.hidden);
  assert.equal(P.doc.activeElement, node);
  for (const selector of ['.pr-shade', '.pr-x']) {
    node.click();
    P.$(selector).click();
    assert.ok(sheet.hidden);
    assert.equal(P.doc.activeElement, node);
  }
});

test('У каждого неверного числа своё пояснение, исправление и сброс снимают связь с ошибкой', async () => {
  const P = await example();
  const share = P.$('input[name="share"]');
  const rate = P.$('input[name="rate"]');
  const volume = P.$('.pr-pair input');
  const type = (input, value) => { input.value = value; input.fire('input'); };
  const message = (input) => {
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    const error = input.parentNode.querySelector('.pr-range');
    assert.equal(error.getAttribute('id'), input.getAttribute('aria-describedby'));
    return error.textContent;
  };
  const clear = (input) => {
    assert.equal(input.getAttribute('aria-invalid'), 'false');
    assert.equal(input.getAttribute('aria-describedby'), null);
    assert.equal(input.parentNode.querySelector('.pr-range'), null);
  };
  type(share, '101');
  type(rate, '');
  type(volume, '100001');
  assert.match(message(share), /100%/);
  assert.match(message(rate), /₽/);
  assert.match(message(volume), /100000/);
  assert.equal(new Set([share, rate, volume].map((e) => e.getAttribute('aria-describedby'))).size, 3);
  type(share, '1.234');
  assert.match(message(share), /двух знаков/);
  type(share, '50');
  clear(share);
  assert.match(message(rate), /₽/);
  P.$$('button').find((b) => b.textContent === 'Сбросить допущения').click();
  [share, rate, volume].forEach(clear);
});
