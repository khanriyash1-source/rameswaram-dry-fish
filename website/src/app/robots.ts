import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/cart', '/checkout', '/profile', '/orders'],
      },
    ],
    sitemap: 'https://rameswaramdryfish.com/sitemap.xml',
  };
}
