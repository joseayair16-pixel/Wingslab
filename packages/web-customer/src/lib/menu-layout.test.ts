import fs from 'node:fs';
import path from 'node:path';

const projectFile = (file: string) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');

describe('customer product layout', () => {
  test('uses the public restaurant menuLayout and falls back to cards', () => {
    const storefront = projectFile('src/app/restaurantes/[restaurantId]/Storefront.tsx');
    expect(storefront).toContain("menuLayout={restaurant.menuLayout === 'list' ? 'list' : 'cards'}");
    expect(storefront).toContain("gridClassName={isListLayout ? 'wl-products-list' : 'wl-products-grid'}");
    expect(storefront).toContain('function MenuProductRow');
  });

  test('list rows keep the compact horizontal style isolated from the card grid', () => {
    const css = projectFile('src/styles/globals.css');
    expect(css).toContain('.wl-products-list { display:grid; grid-template-columns:minmax(0,1fr)');
    expect(css).toContain('.wl-product-row-media { position:relative; width:112px; height:112px;');
    expect(css).toContain('.wl-menu .wl-products-list .wl-product-row-add');
    expect(css).not.toContain('.wl-products-list [data-wl-product] > div { display:flex; flex-direction:column');
  });
});
