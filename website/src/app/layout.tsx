import type { Metadata } from "next";
import { Poppins, Inter } from "next/font/google";
import "./globals.css";
import Layout from '@/components/Layout';
import { FirebaseAuthProvider } from '@/components/FirebaseAuthProvider';

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800", "900"],
  variable: '--font-poppins',
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800", "900"],
  variable: '--font-inter',
});

const siteUrl = 'https://rameswaramdryfish.com';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'Rameswaram Dry Fish - Premium Sun-Dried Fish Online | Karuvadu',
    template: '%s | Rameswaram Dry Fish',
  },
  description: 'Buy premium sun-dried fish online from Rameswaram, Tamil Nadu. Nethili Karuvadu, Ayirai, Sennakuni, Kilicha, Vaalai, Netthili Podi & more. 100% natural, sun-dried, hygienic packing. Delivery across Tamil Nadu.',
  keywords: [
    'rameswaram dry fish',
    'rameswaramdryfish',
    'rameswaram dry fish online',
    'karuvadu',
    'karuvadu online',
    'nethili karuvadu',
    'nethili karuvadu online',
    'dry fish online',
    'dry fish tamil nadu',
    'sun dried fish',
    'karuvadu rameswaram',
    'ayirai karuvadu',
    'sennakuni karuvadu',
    'kilicha karuvadu',
    'vaalai karuvadu',
    'nethili podi karuvadu',
    'rameswaram seafood',
    'tamil nadu karuvadu',
    'buy dry fish online india',
  ],
  authors: [{ name: 'Rameswaram Dry Fish', url: siteUrl }],
  creator: 'Rameswaram Dry Fish',
  publisher: 'Rameswaram Dry Fish',
  formatDetection: {
    email: true,
    address: true,
    telephone: true,
  },
  alternates: {
    canonical: '/',
  },
  openGraph: {
    title: 'Rameswaram Dry Fish - Premium Sun-Dried Fish Online',
    description: 'Premium coastal flavors delivered. Hand-selected Nethili Karuvadu, 100% natural sun-dried fish from Rameswaram. Hygienic packing, Tamil Nadu delivery.',
    url: siteUrl,
    siteName: 'Rameswaram Dry Fish',
    images: [
      {
        url: '/hero-desktop.jpg',
        width: 1536,
        height: 477,
        alt: 'Premium Coastal Flavors Delivered - Rameswaram Dry Fish',
      },
      {
        url: '/logo-trimmed.png',
        width: 371,
        height: 192,
        alt: 'Rameswaram Dry Fish Logo',
      },
    ],
    locale: 'en_IN',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Rameswaram Dry Fish - Premium Sun-Dried Fish Online',
    description: 'Premium Nethili Karuvadu & coastal dry fish from Rameswaram. 100% natural, sun-dried, hygienic packing. Order online, Tamil Nadu delivery.',
    images: ['/hero-desktop.jpg'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '32x32' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  manifest: '/manifest.webmanifest',
  category: 'food',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: 'Rameswaram Dry Fish',
    url: siteUrl,
    logo: `${siteUrl}/logo-trimmed.png`,
    image: `${siteUrl}/hero-desktop.jpg`,
    description: 'Premium sun-dried fish from Rameswaram, Tamil Nadu. Nethili Karuvadu, Ayirai, Sennakuni and more. 100% natural, hygienic packing.',
    address: {
      '@type': 'PostalAddress',
      addressLocality: 'Rameswaram',
      addressRegion: 'Tamil Nadu',
      addressCountry: 'IN',
    },
    areaServed: {
      '@type': 'State',
      name: 'Tamil Nadu',
    },
    telephone: '+919840443055',
    email: 'nama@rameswaram.com',
    sameAs: [],
  };

  const organizationJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'Rameswaram Dry Fish',
    url: siteUrl,
    logo: `${siteUrl}/logo-trimmed.png`,
    image: `${siteUrl}/logo-trimmed.png`,
  };

  const websiteJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Rameswaram Dry Fish',
    url: siteUrl,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${siteUrl}/shop?search={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };

  return (
    <html
      lang="en"
      className={`${poppins.variable} ${inter.variable} h-full antialiased`}
    >
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }}
        />
      </head>
      <body className="min-h-full flex flex-col font-poppins text-text-DEFAULT bg-background-dark">
        <FirebaseAuthProvider>
          <Layout>{children}</Layout>
        </FirebaseAuthProvider>
      </body>
    </html>
  );
}
