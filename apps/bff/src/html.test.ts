import './test/upstream.ts';
import { expect, test } from 'bun:test';

import { renderBootstrap } from './html.ts';

const TEMPLATE =
    '<head><link rel="preload" href="/moon.png" as="image" data-pages="login register"></head>' +
    '<body><script id="bootstrap" type="application/json"></script></body>';

const render = (page: Parameters<typeof renderBootstrap>[4]) =>
    renderBootstrap(TEMPLATE, { user: null }, new Headers(), 200, page).text();

test('предзагрузка остаётся на страницах из data-pages', async () => {
    expect(await render('login')).toContain('href="/moon.png"');
    expect(await render('register')).toContain('href="/moon.png"');
});

test('предзагрузка убирается на других страницах', async () => {
    expect(await render('index')).not.toContain('moon.png');
    expect(await render(undefined)).not.toContain('moon.png');
});
