import type { PublicRestaurantDetail } from './public-menu-types';
import {
  createRestaurantStructuredData,
  createStorefrontMetadata,
  resolveShareImage,
  serializeStructuredData,
} from './public-site-seo';
import {
  resolvePublicPhone,
  resolvePublicRestaurantAddress,
  resolvePublicRestaurantName,
} from './public-restaurant-profile';

const restaurant: PublicRestaurantDetail = {
  id: 'restaurant-1',
  name: 'WingsLab Centro',
  description: 'Alitas, hamburguesas y bebidas preparadas al momento.',
  address: 'Av. Principal 123',
  region: 'centro',
  regionName: 'Centro',
  logo: null,
  coverImage: 'data:image/webp;base64,abc',
  contactPhone: '+52 555 000 0000',
  instagram: 'https://www.instagram.com/wingslab/',
  facebook: 'javascript:alert(1)',
  tiktok: 'https://www.tiktok.com/@wingslab',
  businessType: 'RESTAURANT',
  status: 'ACTIVE',
  isOpen: true,
  hasOwnDelivery: true,
  minDeliveryTime: 30,
  maxDeliveryTime: 60,
  latitude: 19.4326,
  longitude: -99.1332,
  operatingHours: [
    { dayOfWeek: 5, shiftIndex: 0, openTime: '12:00', closeTime: '22:00', isClosed: false },
    { dayOfWeek: 6, shiftIndex: 0, openTime: '00:00', closeTime: '00:00', isClosed: true },
  ],
  categories: [],
};

describe('public restaurant SEO metadata', () => {
  test('derives title, description, canonical, and social card from the WingsLab profile', () => {
    const metadata = createStorefrontMetadata(restaurant, 'https://wingslab.example');

    expect(metadata.title).toEqual({
      absolute: 'WingsLab | Alitas y sándwiches de pollo en Ciudad Altamirano',
    });
    expect(metadata.description).toContain('Ciudad Altamirano, Guerrero');
    expect(metadata.description).toContain('sándwiches de pollo');
    expect(metadata.description).toContain('recoger o recibir a domicilio');
    expect(metadata.alternates?.canonical).toBe('/');
    expect(metadata.openGraph).toMatchObject({
      siteName: 'WingsLab Centro',
      url: 'https://wingslab.example',
      locale: 'es_MX',
      images: [{
        url: 'https://wingslab.example/og-wingslab.png',
        width: 1200,
        height: 630,
        type: 'image/png',
      }],
    });
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      images: ['https://wingslab.example/og-wingslab.png'],
    });
    expect(metadata.robots).toMatchObject({
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
    });
  });

  test('prefers explicit SEO overrides configured in the restaurant panel', () => {
    const metadata = createStorefrontMetadata(
      {
        ...restaurant,
        seoTitle: 'Alitas a domicilio en la ciudad',
        seoDescription: 'Pide alitas buffalo y combos para compartir con entrega propia.',
      },
      'https://wingslab.example',
    );

    expect(metadata.title).toEqual({ absolute: 'Alitas a domicilio en la ciudad' });
    expect(metadata.description).toBe('Pide alitas buffalo y combos para compartir con entrega propia.');
    expect(metadata.openGraph).toMatchObject({
      title: 'Alitas a domicilio en la ciudad',
      description: 'Pide alitas buffalo y combos para compartir con entrega propia.',
    });
  });

  test('uses the branded share card instead of legacy inline media or insecure external images', () => {
    expect(resolveShareImage(restaurant, 'https://wingslab.example'))
      .toBe('https://wingslab.example/og-wingslab.png');
    expect(resolveShareImage({ ...restaurant, coverImage: 'https://cdn.example/cover.jpg' }, 'https://wingslab.example'))
      .toBe('https://cdn.example/cover.jpg');
    expect(resolveShareImage({ ...restaurant, coverImage: 'http://untrusted.example/image.jpg' }, 'https://wingslab.example'))
      .toBe('https://wingslab.example/og-wingslab.png');
    expect(resolveShareImage({ ...restaurant, logo: '/SaDeL.png' }, 'https://wingslab.example'))
      .toBe('https://wingslab.example/og-wingslab.png');
  });

  test('omits old demo profile values and exposes real menu sections in structured data', () => {
    const legacy: PublicRestaurantDetail = {
      ...restaurant,
      name: 'Wingslabs',
      description: 'Restaurante ficticio para desarrollo local.',
      seoTitle: null,
      seoDescription: null,
      address: 'C. de Melchor Ocampo 67, Centro histórico de Morelia, 58000 Morelia, Mich., México, No. 67',
      regionName: 'WingsLab (fictional)',
      contactPhone: '5500000001',
      instagram: null,
      facebook: 'javascript:alert(1)',
      tiktok: null,
      latitude: 19.7037251,
      longitude: -101.1919092,
      operatingHours: [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        dayOfWeek: day,
        shiftIndex: 0,
        openTime: '00:00',
        closeTime: '23:59',
        isClosed: false,
      })),
      categories: [{
        id: 'cat-1',
        name: 'Sandwiches',
        products: [{
          id: 'prod-1',
          name: 'Buffalo',
          description: 'Pan brioche con tender de pollo empanizado bañado en salsa buffalo.',
          price: 140,
        }],
      }, {
        id: 'cat-2',
        name: 'Sides',
        products: [{
          id: 'prod-2',
          name: 'Alitas',
          description: '5 piezas de alitas bañadas en salsa de tu elección.',
          price: 150,
        }],
      }],
    };

    expect(resolvePublicRestaurantName(legacy)).toBe('WingsLab');
    expect(resolvePublicRestaurantAddress(legacy)).toBe('Ciudad Altamirano, Guerrero, México');
    expect(resolvePublicPhone(legacy)).toBeNull();

    const metadata = createStorefrontMetadata(legacy, 'https://wingslab.example');
    expect(metadata.description).not.toMatch(/ficticio|morelia|sadel/i);
    expect(metadata.openGraph).toMatchObject({ siteName: 'WingsLab' });

    const structuredData = createRestaurantStructuredData(legacy, 'https://wingslab.example');
    expect(structuredData).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Restaurant',
      '@id': 'https://wingslab.example/#restaurant',
      name: 'WingsLab',
      url: 'https://wingslab.example',
      logo: 'https://wingslab.example/wingslab-oficial-1024.png',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Ciudad Altamirano',
        addressRegion: 'Guerrero',
        addressCountry: 'MX',
      },
      areaServed: [
        { '@type': 'City', name: 'Ciudad Altamirano' },
        { '@type': 'AdministrativeArea', name: 'Guerrero' },
      ],
      servesCuisine: ['Alitas', 'Sándwiches de pollo', 'Boneless', 'Comida rápida'],
      currenciesAccepted: 'MXN',
      sameAs: ['https://www.instagram.com/wingslabmx/'],
    });
    expect(structuredData.address).not.toHaveProperty('streetAddress');
    expect(structuredData).not.toHaveProperty('telephone');
    expect(structuredData).not.toHaveProperty('geo');
    expect(structuredData).not.toHaveProperty('openingHoursSpecification');

    const menu = structuredData.hasMenu as Record<string, unknown>;
    expect(menu).toMatchObject({
      '@type': 'Menu',
      url: 'https://wingslab.example',
    });
    expect(menu.hasMenuSection).toEqual([
      {
        '@type': 'MenuSection',
        name: 'Sandwiches',
        hasMenuItem: [{
          '@type': 'MenuItem',
          name: 'Buffalo',
          description: 'Pan brioche con tender de pollo empanizado bañado en salsa buffalo.',
          offers: { '@type': 'Offer', price: '140.00', priceCurrency: 'MXN' },
        }],
      },
      {
        '@type': 'MenuSection',
        name: 'Sides',
        hasMenuItem: [{
          '@type': 'MenuItem',
          name: 'Alitas',
          description: '5 piezas de alitas bañadas en salsa de tu elección.',
          offers: { '@type': 'Offer', price: '150.00', priceCurrency: 'MXN' },
        }],
      },
    ]);
  });

  test('emits only configured structured data and safely serializes user text', () => {
    const structuredData = createRestaurantStructuredData(
      { ...restaurant, description: '</script><script>alert(1)</script>' },
      'https://wingslab.example',
    );
    const serialized = serializeStructuredData({ ...structuredData, name: '</script>' });

    expect(structuredData).toMatchObject({
      '@type': 'Restaurant',
      name: restaurant.name,
      url: 'https://wingslab.example',
      hasMenu: 'https://wingslab.example',
      telephone: restaurant.contactPhone,
      sameAs: ['https://www.instagram.com/wingslab/', 'https://www.tiktok.com/@wingslab'],
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'Av. Principal 123',
        addressLocality: 'Ciudad Altamirano',
        addressRegion: 'Guerrero',
        addressCountry: 'MX',
      },
    });
    expect(structuredData.description).not.toContain('<script>');
    expect(structuredData.openingHoursSpecification).toHaveLength(1);
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script');
  });
});
