import type { Metadata } from "next";
import localFont from "next/font/local";
import "../globals.css";
import "../interior.css";
import "../dark-mode.css";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { routing } from "@/i18n/routing";
import SiteFooter from "@/components/site-footer";
import CookieNotice from "@/components/cookie-notice";
import GoogleAnalytics from "@/components/google-analytics";
import StructuredData from "@/components/structured-data";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import ThemeSync from "@/components/theme-sync";
import {
  absoluteUrl,
  DEFAULT_SHARE_IMAGE,
  getSiteUrl,
  htmlLanguageTags,
} from "@/lib/seo";

const directoryFont = localFont({
  src: "../../public/fonts/InterVariable-ui.woff2",
  variable: "--font-directory",
  display: "swap",
  weight: "100 900",
  adjustFontFallback: false,
});

// Company names and other content can use glyphs outside the UI subset.
const directoryFontExtended = localFont({
  src: "../../public/fonts/InterVariable.woff2",
  variable: "--font-directory-extended",
  display: "swap",
  weight: "100 900",
  preload: false,
  // Inter has no emoji glyphs. Let the platform draw them without fetching this file.
  declarations: [{
    prop: "unicode-range",
    value: "U+0000-052F,U+0E3F,U+1D00-27FF,U+2900-2EFF,U+A600-A7FF,U+A900-A9FF,U+E000-E2FF,U+EE00-EEFF,U+F600-F6FF,U+FE00-FEFF,U+1F12F-1F149,U+1F16A-1F16B,U+1F850,U+1F852",
  }],
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "Metadata" });
  const faviconVersion = "20261025-original-logo";

  return {
    metadataBase: new URL(getSiteUrl()),
    applicationName: "Findelio",
    title: t("title"),
    description: t("description"),
    authors: [{ name: "Findelio", url: getSiteUrl() }],
    creator: "Findelio",
    publisher: "Findelio",
    icons: {
      icon: [
        { url: `/favicon.ico?v=${faviconVersion}`, type: "image/x-icon" },
        { url: `/favicon.svg?v=${faviconVersion}`, type: "image/svg+xml" },
      ],
      shortcut: [`/favicon.ico?v=${faviconVersion}`],
      apple: `/favicon.svg?v=${faviconVersion}`,
    },
    formatDetection: {
      email: false,
      address: false,
      telephone: false,
    },
    openGraph: {
      title: t("title"),
      description: t("description"),
      siteName: "Findelio",
      type: "website",
      images: [
        {
          url: absoluteUrl(DEFAULT_SHARE_IMAGE),
          width: 1200,
          height: 630,
          alt: t("title"),
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: t("title"),
      description: t("description"),
      images: [absoluteUrl(DEFAULT_SHARE_IMAGE)],
    },
  };
}

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  setRequestLocale(locale);
  const messages = await getMessages();
  const organizationData = {
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${getSiteUrl()}/#organization`,
    name: "Findelio",
    legalName: "Webpixels",
    url: getSiteUrl(),
    logo: absoluteUrl("/findelio-logo-horizontal.svg"),
    email: "info@findelio.ch",
    telephone: "+41766137772",
    address: {
      "@type": "PostalAddress",
      streetAddress: "Kirchgasse 13",
      postalCode: "8532",
      addressLocality: "Warth",
      addressCountry: "CH",
    },
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "customer service",
      email: "info@findelio.ch",
      telephone: "+41766137772",
      availableLanguage: routing.locales.map(
        (supportedLocale) => htmlLanguageTags[supportedLocale],
      ),
    },
  };

  return (
    <html lang={htmlLanguageTags[locale]} className={`${directoryFont.variable} ${directoryFontExtended.variable}`} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script id="findelio-theme-init" dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <GoogleAnalytics />
      </head>
      <body suppressHydrationWarning>
        <ThemeSync locale={locale} />
        <StructuredData data={organizationData} />
        <NextIntlClientProvider messages={messages}>
          <div className="flex min-h-screen flex-col">
            {children}
            <SiteFooter />
          </div>
          <CookieNotice />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
