import fs from 'node:fs';
import path from 'node:path';
const source = (file: string) => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const projectFile = (file: string) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
describe('customer orders route', () => {
  test('verified payment returns home and the result modal sends the user to the order tracking card', () => {
    const page = source('app/pago/tarjeta/page.tsx');
    const checkout = source('components/CardPaymentCheckout.tsx');
    const modal = source('components/CardPaymentResultModal.tsx');
    expect(page).toContain('CardPaymentCheckout');
    expect(checkout).toContain("router.replace('/')");
    expect(modal).toContain('wl:focus-active-order');
    expect(modal).toContain('Aceptar');
    expect(modal).not.toContain('/cuenta#pedidos');
    expect(modal).not.toContain('Ver mis pedidos');
    expect(checkout).not.toContain('href="/pedidos"');
  });
  test('legacy /pedidos links redirect instead of returning 404', () => {
    const config = projectFile('next.config.js');
    expect(config).toContain("source: '/pedidos'");
    expect(config).toContain("destination: '/cuenta#pedidos'");
  });
  test('an unavailable card session returns to checkout with an informational dialog', () => {
    const checkout = source('components/CardPaymentCheckout.tsx');
    const storefront = source('app/restaurantes/[restaurantId]/Storefront.tsx');
    expect(checkout).toContain('cardNotice=unavailable');
    expect(storefront).toContain('card-session-notice-title');
    expect(storefront).toContain("url.searchParams.delete('cardNotice')");
  });

  test('card payment stays in the same document and the legacy route preserves its notice', () => {
    const storefront = source('app/restaurantes/[restaurantId]/Storefront.tsx');
    const legacy = source('app/restaurantes/[restaurantId]/page.tsx');
    expect(storefront).toContain('<CardPaymentCheckout');
    expect(storefront).not.toContain("router.push('/pago/tarjeta')");
    expect(legacy).toContain("'cardNotice'");
    expect(legacy).not.toContain("'checkout'");
  });

  test('opening the customer app always starts at the storefront home and removes ephemeral checkout params', () => {
    const storefront = source('app/restaurantes/[restaurantId]/Storefront.tsx');
    const checkout = source('components/CardPaymentCheckout.tsx');
    const loading = source('app/pago/tarjeta/loading.tsx');
    expect(storefront).not.toContain("urlSearchParams?.checkout === 'true'");
    expect(storefront).toContain('const [isCheckoutOpen, setIsCheckoutOpen] = useState(false)');
    expect(storefront).toContain("url.searchParams.delete('checkout')");
    expect(storefront).toContain('backHref="/"');
    expect(checkout).toContain("backHref = '/'");
    expect(loading).not.toContain('checkout=true');
  });
});
