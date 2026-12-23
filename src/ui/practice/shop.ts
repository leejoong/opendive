/** Shop: a long list of goods with prices, a search, a cart, and a button that spends make-believe money. */

import { button, make } from './parts.ts';
import type { App } from './windows.ts';
import { goodsOf, money } from './world.ts';

export const shop: App = {
  place: { left: 150, top: 30, width: 980, height: 600 },

  start(window, desk) {
    const { words, language } = desk;
    const goods = goodsOf(language);

    const put = (id: string, change: 1 | -1): void => {
      const line = desk.world.cart.find((entry) => entry.goods === id);
      if (line) line.count += change;
      else desk.world.cart.push({ goods: id, count: 1 });
      desk.world.cart = desk.world.cart.filter(({ count }) => count > 0);
      window.tell('');
      desk.changed();
    };

    const search = make('input', { type: 'search', 'aria-label': words.search, placeholder: words.search, spellcheck: 'false', autocomplete: 'off' });
    const shelf = make('ul', { 'aria-label': words.goods });
    const nothing = make('p', { class: 'hint' });
    const showShelf = (): void => {
      const wanted = search.value.trim().toLowerCase();
      const found = goods.filter(({ name }) => name.toLowerCase().includes(wanted));
      shelf.replaceChildren(...found.map(({ id, name, price }) =>
        make('li', {}, make('span', {}, name), make('small', {}, money(price, language)), button(words.add, () => put(id, 1), { 'aria-label': words.addGoods(name) }))));
      nothing.textContent = found.length > 0 ? '' : words.notFound(search.value.trim());
    };
    search.addEventListener('input', showShelf);

    const lines = make('ul', { 'aria-label': words.cart });
    const total = make('p', { class: 'total' });
    const buy = button(words.buy, () => {
      const sum = totalOf();
      desk.world.orders.push({ lines: desk.world.cart, total: sum });
      desk.world.cart = [];
      desk.changed();
      window.tell(words.ordered(money(sum, language)));
    }, { class: 'strong' });
    const entries = (): Array<{ id: string; name: string; price: number; count: number }> =>
      desk.world.cart.map(({ goods: id, count }) => ({ ...goods.find((item) => item.id === id)!, count }));
    // Prices have cents, and cents do not add up exactly in floating point.
    const totalOf = (): number => Math.round(entries().reduce((sum, { price, count }) => sum + price * count, 0) * 100) / 100;

    window.draw = () => {
      const all = entries();
      lines.replaceChildren(...all.map(({ id, name, price, count }) => make('li', {},
        make('span', {}, name), make('small', {}, money(price * count, language)),
        button('−', () => put(id, -1), { 'aria-label': words.oneLess(name) }), make('output', {}, String(count)),
        button('+', () => put(id, 1), { 'aria-label': words.oneMore(name) }))));
      total.replaceChildren(...(all.length > 0 ? [make('b', {}, words.total), make('b', {}, money(totalOf(), language))] : [words.cartEmpty]));
      buy.disabled = all.length === 0;
    };

    window.body.append(
      make('div', { class: 'main' }, search, shelf, nothing),
      make('div', { class: 'side' }, make('h2', {}, words.cart), lines, total, buy),
    );
    showShelf();
    search.focus();
  },
};
