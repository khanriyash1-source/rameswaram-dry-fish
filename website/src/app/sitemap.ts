import type { MetadataRoute } from 'next';
import { asString, fetchAdminProductDocuments } from '@/lib/firestore-rest';

const siteUrl = 'https://rameswaramdryfish.com';

async function getProductSlugs(): Promise<string[]> {
  try {
    const documents = await fetchAdminProductDocuments();
    const slugs = documents
      .map((document) => asString(document.slug))
      .filter((slug): slug is string => Boolean(slug));
    if (slugs.length > 0) return slugs;
    throw new Error('No slugs');
  } catch {
    // Fallback to known slugs
    return [
      'nethili-karuvadu',
      'podi-nethili-karuvadu',
      'kilicha-karuvadu',
      'sennakuni-karuvadu',
      'vaalai-karuvadu',
      'masi-thool-karuvadu',
      'kaintha-iraal-karuvadu',
      'vanjiram-karuvadu',
      'thundu-karuvadu',
      'paal-sura-karuvadu',
      'thirukkai-karuvadu',
      'ayirai-karuvadu',
    ];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const slugs = await getProductSlugs();

  const staticPages: MetadataRoute.Sitemap = [
    { url: siteUrl, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${siteUrl}/shop`, lastModified: now, changeFrequency: 'daily', priority: 0.9 },
    { url: `${siteUrl}/about`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${siteUrl}/contact`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${siteUrl}/shipping`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${siteUrl}/returns`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${siteUrl}/faqs`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
  ];

  const productPages: MetadataRoute.Sitemap = slugs.map((slug) => ({
    url: `${siteUrl}/shop/${slug}`,
    lastModified: now,
    changeFrequency: 'weekly' as const,
    priority: 0.8,
  }));

  return [...staticPages, ...productPages];
}
