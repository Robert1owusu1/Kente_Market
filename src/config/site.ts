// FILE LOCATION: src/config/site.ts
// DESCRIPTION: The public site address, in ONE place. Used for canonical URLs,
//   Open Graph images and JSON-LD. Set VITE_SITE_URL at build time (e.g.
//   https://bonwirekente.com); when unset, the current browser origin is used,
//   which is right for local dev and same-origin deploys. The static SEO files
//   in public/ (sitemap.xml, robots.txt, llms.txt, security.txt) carry a
//   __SITE_URL__ token that the siteUrlFiles plugin in vite.config.js fills in.
const fromEnv = (import.meta.env.VITE_SITE_URL as string | undefined)?.trim();
const fromBrowser = typeof window !== 'undefined' ? window.location.origin : '';

export const SITE_URL = (fromEnv || fromBrowser).replace(/\/+$/, '');

/** Absolute URL for a site path, e.g. siteUrl('/product/12'). */
export const siteUrl = (path = '/'): string => `${SITE_URL}${path.startsWith('/') ? path : `/${path}`}`;

/** Default social-share image. */
export const OG_COVER = siteUrl('/og-cover.png');
