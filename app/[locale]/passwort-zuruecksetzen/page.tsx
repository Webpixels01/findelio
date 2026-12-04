import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { AppLocale } from "@/i18n/routing";
import SiteHeader from "@/components/site-header";
import PasswordResetForm from "@/components/password-reset-form";
import { privatePageMetadata } from "@/lib/seo";
export const metadata = { ...privatePageMetadata, referrer: "no-referrer" as const };
export default async function PasswordPage({ params }: { params: Promise<{ locale: AppLocale }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("PasswordReset");
  return <><SiteHeader /><main className="page-shell public-page auth-page bg-[var(--surface)] py-16"><div className="site-container">
    <header className="page-hero"><h1 className="text-3xl font-extrabold">{t("resetTitle")}</h1><p className="my-5 text-[var(--muted)]">{t("resetDescription")}</p></header>
    <Suspense fallback={<p>{t("busy")}</p>}><PasswordResetForm reset /></Suspense>
  </div></main></>;
}
