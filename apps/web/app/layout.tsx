import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { LocaleProvider } from '@/components/locale-provider';
import { appName, tenantBaseDomain } from '@/lib/config';
import { documentTitle, documentTitleTemplate } from '@/lib/branding';
import { getLocaleContext } from '@/lib/locale';
import { tenantLabel } from '@/lib/tenant';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const { t } = await getLocaleContext();
  const slug = requestHeaders.get('x-tenant-slug');
  const label = slug ? tenantLabel(slug) : null;
  const base = process.env.WEB_PUBLIC_URL ?? `http://${tenantBaseDomain}:3000`;
  return {
    metadataBase: new URL(base),
    title: {
      default: documentTitle(appName, label),
      template: documentTitleTemplate(appName, label),
    },
    description: t('meta.description'),
    applicationName: appName,
    robots: { index: false, follow: false },
    icons: { icon: '/favicon.svg' },
    openGraph: {
      type: 'website',
      siteName: appName,
      title: documentTitle(appName, label),
      description: t('meta.socialDescription'),
    },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>): Promise<ReactNode> {
  const { locale, t } = await getLocaleContext();
  return (
    <html lang={locale}>
      <body>
        <LocaleProvider locale={locale}>
          <a className="skip-link" href="#main">
            {t('shell.skipToContent')}
          </a>
          {children}
        </LocaleProvider>
      </body>
    </html>
  );
}
