import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { appName, tenantBaseDomain } from '@/lib/config';
import { documentTitle, documentTitleTemplate } from '@/lib/branding';
import { tenantLabel } from '@/lib/tenant';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const slug = requestHeaders.get('x-tenant-slug');
  const label = slug ? tenantLabel(slug) : null;
  const base = process.env.WEB_PUBLIC_URL ?? `http://${tenantBaseDomain}:3000`;
  return {
    metadataBase: new URL(base),
    title: {
      default: documentTitle(appName, label),
      template: documentTitleTemplate(appName, label),
    },
    description:
      'Multi-tenant SaaS platform: organizations, members, orders, inventory, files and audit.',
    applicationName: appName,
    robots: { index: false, follow: false },
    icons: { icon: '/favicon.svg' },
    openGraph: {
      type: 'website',
      siteName: appName,
      title: documentTitle(appName, label),
      description: 'Multi-tenant operations with per-organization isolation.',
    },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es">
      <body>
        <a className="skip-link" href="#main">
          Saltar al contenido principal
        </a>
        {children}
      </body>
    </html>
  );
}
