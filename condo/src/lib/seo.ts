import { AGENCY, AGENCY_FMT } from "../../../shared/agency";
import { BRAND } from "../constants";

const SITE_ORIGIN = "https://www.protectmycondo.com";
const agencyId = AGENCY.site + "/#organization";
const websiteId = SITE_ORIGIN + "/#website";
const brandId = SITE_ORIGIN + "/#brand";

export const absoluteUrl = (path: string) => new URL(path, SITE_ORIGIN).href;
export const canonicalUrl = (path = "/") => absoluteUrl(path.replace(/\/*$/, "/"));

// Keep a single licensed organization across both brand sites.
export function siteGraph({canonical, title, description, extra}: {
  canonical: string; title: string; description: string; extra: Record<string, unknown>[];
}) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "InsuranceAgency",
        "@id": agencyId,
        name: AGENCY_FMT.displayName,
        legalName: AGENCY.name,
        url: AGENCY_FMT.siteHref,
        telephone: AGENCY_FMT.phoneIntl,
        brand: { "@id": brandId },
        address: {
          "@type": "PostalAddress",
          streetAddress: AGENCY.addressLine1,
          addressLocality: AGENCY.city,
          addressRegion: AGENCY.state,
          postalCode: AGENCY.zip,
          addressCountry: "US",
        },
      },
      {
        "@type": "Brand", "@id": brandId, name: BRAND, alternateName: "ProtectMyCondo",
        url: canonicalUrl(), logo: absoluteUrl("/logo.svg"),
      },
      {
        "@type": "WebSite", "@id": websiteId, name: BRAND, alternateName: "ProtectMyCondo",
        url: canonicalUrl(), publisher: { "@id": agencyId },
      },
      {
        "@type": "WebPage", "@id": canonical + "#webpage", name: title, description,
        url: canonical, isPartOf: { "@id": websiteId }, publisher: { "@id": agencyId },
      },
      ...extra,
    ],
  };
}
export function faqPageSchema(
  canonical: string,
  faqs: { q: string; a: string }[]
): Record<string, unknown> {
  return {
    "@type": "FAQPage",
    "@id": `${canonical}#faq`,
    mainEntityOfPage: { "@id": `${canonical}#webpage` },
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.q,
      acceptedAnswer: { "@type": "Answer", text: faq.a },
    })),
  };
}
export function breadcrumbSchema(
  trail: { name: string; path: string }[]
): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    "@id": `${canonicalUrl(trail[trail.length - 1]?.path ?? "")}#breadcrumb`,
    itemListElement: trail.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: canonicalUrl(crumb.path),
    })),
  };
}
