/* Deployment-controlled identity, never selected from a browser URL or payload. */
export const WINGSLAB_BUSINESS = Object.freeze({
  restaurantId: 'cmwgvmcia0006s4mlqs7brrh7',
  name: 'WingsLab',
  ownDeliveryOnly: true,
});

/**
 * Public identity used for metadata, share cards and structured data.
 *
 * It is deployment-controlled on purpose: the menu and order data may come
 * from the database, but the public description of the business must not fall
 * back to old demo/SaDeL values when the restaurant profile is incomplete.
 */
export const WINGSLAB_PUBLIC_PROFILE = Object.freeze({
  name: 'WingsLab',
  city: 'Ciudad Altamirano',
  state: 'Guerrero',
  country: 'México',
  countryCode: 'MX',
  addressLocality: 'Ciudad Altamirano',
  addressRegion: 'Guerrero',
  locationLabel: 'Ciudad Altamirano, Guerrero, México',
  description:
    'Restaurante de alitas, boneless y sándwiches de pollo en Ciudad Altamirano, Guerrero. Pide en línea para recoger o recibir a domicilio.',
  seoTitle: 'WingsLab | Alitas y sándwiches de pollo en Ciudad Altamirano',
  seoDescription:
    'WingsLab: alitas, boneless y sándwiches de pollo en Ciudad Altamirano, Guerrero. Malteadas, bebidas y pedidos en línea para recoger o recibir a domicilio.',
  cuisines: ['Alitas', 'Sándwiches de pollo', 'Boneless', 'Comida rápida'],
  keywords: [
    'WingsLab',
    'alitas Ciudad Altamirano',
    'sándwiches de pollo Ciudad Altamirano',
    'boneless',
    'comida a domicilio Guerrero',
    'restaurante Ciudad Altamirano',
  ],
  logoPath: '/wingslab-oficial-1024.png',
  shareImagePath: '/og-wingslab.png',
  instagram: 'https://www.instagram.com/wingslabmx/',
});
