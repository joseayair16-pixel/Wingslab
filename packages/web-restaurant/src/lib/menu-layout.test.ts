import fs from 'node:fs';
import path from 'node:path';

const projectFile = (file: string) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');

describe('restaurant menu appearance selector', () => {
  test('persists the selected layout through the restaurant profile endpoint', () => {
    const page = projectFile('src/app/page.tsx');
    expect(page).toContain('async function saveMenuLayout');
    expect(page).toContain("path: '/restaurant-panel/perfil'");
    expect(page).toContain('body: JSON.stringify({ menuLayout: next })');
    expect(page).toContain("const menuLayout: 'cards' | 'list' = profile?.menuLayout === 'list' ? 'list' : 'cards'");
  });

  test('offers an accessible selector and live preview for both layouts', () => {
    const page = projectFile('src/app/page.tsx');
    const css = projectFile('src/styles/globals.css');
    expect(page).toContain('role="radiogroup"');
    expect(page).toContain('Vista de productos');
    expect(page).toContain("menuLayout === 'list' ? (");
    expect(page).not.toContain('Menú de {storeDraft.name || profile.name}');
    expect(css).toContain('.wl-menu-layout-option.is-selected');
    expect(css).toContain('.wl-menu-layout-thumb.is-list');
  });
});
