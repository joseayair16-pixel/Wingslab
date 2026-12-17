import { getWingslabSiteUrl } from '@sadel/shared';
import type { MetadataRoute } from 'next';

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getWingslabSiteUrl();
  const lastModified = new Date();
  // Next.js normaliza la canónica raíz sin barra final; el sitemap debe usar
  // exactamente la misma URL para evitar señales contradictorias.
  return [
    {
      url: origin,
      lastModified,
      changeFrequency: 'weekly',
      priority: 1,
    },
    {
      url: `${origin}/privacidad`,
      lastModified,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${origin}/terminos`,
      lastModified,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
  ];
}
