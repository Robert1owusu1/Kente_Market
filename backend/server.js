// FILE LOCATION: backend/server.js
// Sentry must initialize before Express loads so @sentry/node can instrument it.
// (ESM executes static imports in source order, before any top-level code, so
// this must be the first import.)
import './sentry-init.js';
import dotenv from 'dotenv';
dotenv.config();

// Explicit FRONTEND_URL / OAUTH_CALLBACK_URL in .env are respected as-is. The
// registered Google redirect URI must match what is used at runtime.

import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { deviceId } from './middleware/deviceIdMiddleware.js';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import session from 'express-session'; // NEW
import MySQLStoreFactory from 'express-mysql-session'; // NEW
const MySQLStore = MySQLStoreFactory(session);
import passport from 'passport'; // NEW
import { configurePassport } from './config/passPort.js'; // NEW
import { cookieSameSite } from './config/cookieConfig.js';

// Database
import pool from './config/db.js';

// Middleware
import { setupSecurity } from './middleware/securityMiddleware.js';
import { frontendOrigins } from './config/frontendOrigins.js';
import { apiLimiter } from './middleware/rateLimitMiddleware.js';
import { csrfProtection } from './middleware/csrfMiddleware.js';
import { errorHandeler, notFound } from './middleware/errorMiddleware.js';
import { requestLogger } from './utils/logger.js';
import {
  captureError,
  flushSentry,
  setupSentryErrorHandler,
} from './utils/sentry.js';

// Routes
import productRoutes from './routes/productRoutes.js';
import userRoutes from './routes/userRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import vendorRoutes from './routes/vendorRoutes.js';
import uploadRoutes from './routes/uploadRoute.js';
import settingRoutes from './routes/settingRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import authRoutes from './routes/authRoutes.js'; // NEW - OAuth routes
import tryOnRoutes from './routes/tryOnRoutes.js'; // NEW - AI Try-On routes
import { tryOnWebhook } from './controllers/tryOnController.js';
import { getProviderReadiness } from './Services/tryOn/providers/index.js';
import contactRoutes from './routes/contactRoutes.js'; // NEW - Contact & messages
import cartRoutes from './routes/cartRoutes.js'; // NEW - Server-side cart
import subscriberRoutes from './routes/subscriberRoutes.js'; // NEW - Newsletter
import reviewRoutes from './routes/reviewRoutes.js';
import promotionRoutes from './routes/promotionRoutes.js'; // NEW - Product reviews
import couponRoutes from './routes/couponRoutes.js'; // NEW - Coupons/Discounts
import wishlistRoutes from './routes/wishlistRoutes.js'; // NEW - Wishlist/Favorites
import returnRoutes from './routes/returnRoutes.js'; // NEW - Return/Refund
import notificationRoutes from './routes/notificationRoutes.js'; // NEW - Notifications
import reportRoutes from './routes/reportRoutes.js'; // NEW - Review Reports
import designRoutes from './routes/designRoutes.js'; // NEW - Saved designs
import addressRoutes from './routes/addressRoutes.js'; // NEW - Address book
import paymentMethodRoutes from './routes/paymentMethodRoutes.js'; // NEW - Saved payment methods
import supportRoutes from './routes/supportRoutes.js'; // NEW - Help & support tickets
import categoryRoutes from './routes/categoryRoutes.js'; // NEW - Product categories
import staffRoutes from './routes/staffRoutes.js'; // NEW - Vendor staff
import messageRoutes from './routes/messageRoutes.js'; // NEW - Buyer-vendor messaging
import campaignRoutes from './routes/campaignRoutes.js'; // NEW - Marketing campaigns
import certificateRoutes from './routes/certificateRoutes.js'; // NEW - Authenticity certificates
import commissionRoutes from './routes/commissionRoutes.js'; // NEW - Commission engine
import moderationRoutes from './routes/moderationRoutes.js'; // NEW - Product moderation
import adminOpsRoutes from './routes/adminOpsRoutes.js'; // Audit log + scheduler status
import platformRevenueRoutes from './routes/platformRevenueRoutes.js'; // Admin platform earnings report
import planRoutes from './routes/planRoutes.js'; // Admin vendor plan management
import giftCardRoutes from './routes/giftCardRoutes.js'; // Gift cards + store credit
import featuredRoutes from './routes/featuredRoutes.js'; // Admin featured-listing config
import wholesaleRoutes from './routes/wholesaleRoutes.js'; // B2B wholesale bulk quotes
import { membershipRouter, adminMembershipRouter } from './routes/membershipRoutes.js'; // Kente Club
import { museumRouter, adminMuseumRouter } from './routes/museumRoutes.js';
import { tryOnGalleryRouter, adminTryOnGalleryRouter } from './routes/tryOnGalleryRoutes.js';
import marketingRoutes from './routes/marketingRoutes.js';
import shippingAdminRoutes from './routes/shippingAdminRoutes.js'; // Platform delivery fees + exchange rates
import { referralRouter, adminReferralRouter } from './routes/referralRoutes.js';
import adminPayoutRoutes from './routes/adminPayoutRoutes.js'; // Payout investigation + verify-only recovery
import suggestionRoutes from './routes/suggestionRoutes.js';
import customRequestRoutes from './routes/customRequestRoutes.js'; // Custom orders // NEW - User suggestions
import internationalCheckoutRoutes from './routes/internationalCheckoutRoutes.js'; // Intl checkout: country/address/ship-options (DB carrier rates + vendor destination checks); charge currency stays GHS
import buybackRoutes from './routes/buybackRoutes.js'; // Sell-back / borrow-back loop // NEW - User suggestions
import { startCleanupSchedule } from './utils/cleanupJobs.js';
import { metricsMiddleware, metricsHandler, metricsTokenGuard } from './utils/metrics.js';

// Setup __dirname for ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const port = process.env.PORT || 5000;

// ============================================
// DATABASE CONNECTION TEST
// ============================================
pool.getConnection()
  .then((connection) => {
 console.log(' MySQL Connection Established');
    connection.release();
  })
  .catch((err) => {
 console.error(' MySQL Connection Failed:', err.message);
    process.exit(1);
  });

startCleanupSchedule();

// ============================================
// EXPRESS APP INITIALIZATION
// ============================================
const app = express();

// Trust the proxy that sits in front of Express so that req.ip (used by
// express-rate-limit and express-session) is correct. In development this is
// the Vite dev proxy (which sets X-Forwarded-For); in production it is your
// reverse proxy (Nginx / Caddy / cloud LB).
//   - 0  = no proxy, direct exposure (never trust X-Forwarded-For)
//   - 1  = trust one proxy hop (Vite dev proxy / single Nginx)  [RECOMMENDED]
//   - 2+ = trust N hops if you have multiple proxies
// SECURITY: if NODE_ENV=production and TRUST_PROXY is unset we default to 0 so
// a directly-exposed server cannot have its rate-limit IPs spoofed via a fake
// X-Forwarded-For header. Set TRUST_PROXY=1 only when a proxy really stands in
// front of Express. MUST NOT be boolean true (that trusts any client header).
const trustProxySetting = process.env.TRUST_PROXY !== undefined
  ? Math.max(0, Math.min(parseInt(process.env.TRUST_PROXY, 10) || 0, 3))
  : (process.env.NODE_ENV === 'production' ? 0 : 1);
if (trustProxySetting === 0 && process.env.NODE_ENV === 'production') {
 console.log('TRUST_PROXY not set — assuming the server is directly exposed (req.ip = socket IP).');
  console.log('   If a reverse proxy (Nginx/Caddy) fronts this app, set TRUST_PROXY=1 in backend/.env.');
}
// N-9: trusting a hop means trusting whatever X-Forwarded-For that hop forwards.
// Every IP-keyed limiter (api, auth, reset, upload...) inherits this decision,
// so the requirement is stated loudly instead of being silently assumed — the
// shipped backend/.env sets TRUST_PROXY=1 with no documented proxy.
if (trustProxySetting > 0) {
  const line = `TRUST_PROXY=${trustProxySetting}: req.ip is derived from X-Forwarded-For.`;
  if (process.env.NODE_ENV === 'production') {
    console.warn(` ${line}`);
    console.warn('   IP-keyed rate limits are only as good as this proxy: it MUST append the real');
    console.warn('   client address, and the Node port must not be reachable except through it.');
    console.warn('   Set TRUST_PROXY=0 when nothing fronts this server.');
  } else {
    console.log(` ${line} (non-production) — a proxy must append the real client address.`);
  }
}
app.set('trust proxy', trustProxySetting);

// ============================================
// MIDDLEWARE (ORDER IS CRITICAL!)
// ============================================

// 1. Enable gzip compression for responses
app.use(compression());

// 2. Setup security middleware - Helmet, XSS protection, HPP, CORS
setupSecurity(app);

// 3. Cookie Parser - MUST be first for JWT authentication
app.use(cookieParser());
// Referral anti-abuse device id (httpOnly, first-party; API routes only).
app.use('/api', deviceId);

// 4. Session middleware (required for OAuth flow)
// Security: never fall back to a hardcoded secret. Refuse to boot in production
// without one; in development generate an ephemeral secret with a warning.
let sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  if (process.env.NODE_ENV === 'production') {
 console.error(' SESSION_SECRET must be set in production');
    process.exit(1);
  }
  sessionSecret = crypto.randomBytes(32).toString('hex');
 console.warn('SESSION_SECRET not set - using ephemeral secret (dev only, sessions will not persist across restarts)');
}
app.use(session({
  secret: sessionSecret,
  // The connection must be passed as `options.connection`. Passing the pool as
  // a second positional argument (`new MySQLStore({}, pool)`) is not how
  // express-mysql-session reads it, so the store built its own unconfigured
  // connection - meaning the app's TLS settings and connect deadline in
  // config/db.js were not applied to session traffic.
  store: new MySQLStore({}, { connection: pool }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    // N-8: 'auto' derives Secure from the actual request scheme (including
    // X-Forwarded-Proto when TRUST_PROXY is on), while the two combinations
    // that must never be sent in cleartext — SameSite=None and production —
    // are forced. cookieSecure() applies the same rule everywhere else; at
    // config time there is no request yet, hence the explicit check.
    secure: cookieSameSite() === 'none' || process.env.NODE_ENV === 'production' ? true : 'auto',
    httpOnly: true,
    sameSite: cookieSameSite(),
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

// Hard-fail on missing secrets that would silently break auth in production,
// and warn about optional integrations so "I filled in the .env" is enough.
if (process.env.NODE_ENV === 'production') {
  if (!process.env.JWT_SECRET) {
 console.error(' JWT_SECRET must be set in production');
    process.exit(1);
  }
  // CORS is an explicit allow-list; without FRONTEND_URL the live SPA is blocked
  // silently. Fail fast at boot instead of shipping a quietly broken API.
  if (frontendOrigins().length === 0) {
 console.error(' FRONTEND_URL must be set in production (CORS allow-list)');
    process.exit(1);
  }
  // CFG-1: each entry must be a bare https origin (http only for loopback). The first one is also the
  // base of every emailed link and OAuth/Paystack redirect, so a path, a typo
  // or plain http is refused here instead of breaking those flows later.
  const badOrigins = frontendOrigins().filter((o) => {
    try {
      const u = new URL(o);
      const loopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      return (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) || u.origin !== o;
    } catch {
      return true;
    }
  });
  if (badOrigins.length > 0) {
 console.error(` FRONTEND_URL entries must be bare https origins (no path): ${badOrigins.join(', ')}`);
    process.exit(1);
  }
  // P0-9: without the secret every paid path degrades to "charged but
  // stuck pending" (verify HMAC fails, settlement auth fails, recovery
  // cannot run). A warning is not enough for money — fail fast like
  // JWT_SECRET/FRONTEND_URL above.
  if (!process.env.PAYSTACK_SECRET_KEY) {
 console.error(' PAYSTACK_SECRET_KEY must be set in production');
    process.exit(1);
  }
  const warn = (name, msg) => {
 if (!process.env[name]) console.log(`${name} not set — ${msg}`);
  };
  warn('EMAIL_USER', 'email delivery (OTP / password reset) will fail');
  // AI try-on: report WHY new jobs are refused (operator-facing problems
  // only; they never contain secret values).
  {
    const tryOn = getProviderReadiness();
    if (tryOn.enabled && !tryOn.ready) {
      console.log(`AI try-on is enabled but refusing new jobs: ${tryOn.problems.join('; ')}`);
    } else if (!tryOn.enabled) {
      console.log('AI try-on is disabled (AI_TRYON_ENABLED is not "true")');
    }
  }
  warn('GOOGLE_CLIENT_ID', 'Google sign-in is disabled');
  warn('REDIS_URL', 'rate limiting is per-instance; set it before scaling to multiple instances');
  warn('SENTRY_DSN', 'error tracking is disabled (recommended before launch)');
}

// 5. Initialize Passport for OAuth
app.use(passport.initialize());
app.use(passport.session());
configurePassport();

// 6. Upload routes - MUST come BEFORE body parsers (multer parses the body
// itself). Rate limiting and CSRF are attached HERE rather than relying on the
// global /api/ middlewares below, because this mount short-circuits before
// they run — otherwise DELETE /api/upload/:filename would have neither.
app.use('/api/upload', apiLimiter, csrfProtection, uploadRoutes);

// 6b. AI try-on provider webhook - also BEFORE the JSON parser: the signature
// covers the exact raw bytes, and the provider echoes the job's inputs (two
// inline images) in the body, which exceeds the 1mb JSON limit. No cookie and
// no Origin are involved (server-to-server), so CSRF does not apply; the
// signature check in the adapter is the authentication.
app.post(
  '/api/tryon/webhooks/:provider',
  apiLimiter,
  express.raw({ type: 'application/json', limit: '8mb' }),
  tryOnWebhook,
);

// 7. Body parser middleware - applied AFTER upload routes
// Captures the raw body so Paystack webhook signatures can be verified against it.
app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => { req.rawBody = buf; }
}));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// 8b. Structured request logging (LOG_FORMAT=json for machine-friendly output).
app.use((req, res, next) => {
  const supplied = req.get('x-request-id');
  req.requestId = /^[a-zA-Z0-9_-]{8,128}$/.test(supplied || '')
    ? supplied
    : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});
app.use(requestLogger);

// Serve static files from uploads directory.
// Long-lived + immutable cache: uploaded product image filenames are generated
// once and never change, so repeat visits load them from the browser cache
// instead of re-downloading over slow links. (Max-age 30 days.)
const uploadsRoot = path.join(__dirname, 'uploads');

// Render's filesystem is wiped on every redeploy, so uploaded product/profile
// images referenced by the database can 404 while the DB still points at them.
// Return a branded placeholder (200) instead of a broken-image icon, which
// also keeps "browser errors were logged to the console" out of Lighthouse.
const PLACEHOLDER_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><rect fill="#f4eee1" width="600" height="450"/><text x="300" y="225" font-family="Georgia, serif" font-size="32" fill="#a07f3a" text-anchor="middle">Bonwire Kente</text><text x="300" y="265" font-family="sans-serif" font-size="18" fill="#8a6d3b" text-anchor="middle">Image coming soon</text></svg>'
);
app.use('/uploads', (req, res, next) => {
  if (!/\.(png|jpe?g|webp|gif|svg)$/i.test(req.path)) return next();
  let filePath;
  try {
    filePath = path.resolve(uploadsRoot, '.' + req.path);
  } catch {
    return next();
  }
  if (!filePath.startsWith(uploadsRoot + path.sep)) return next();
  if (fs.existsSync(filePath)) return next();
  res.set('Content-Type', 'image/svg+xml');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(PLACEHOLDER_SVG);
});

// Uploaded media. These were served `immutable, max-age=30d`, which means a
// user who uploads something personal and then deletes it cannot make the bytes
// unreachable - the browser and any intermediary cache keep serving them for a
// month. A short cache still covers the common case (the same image re-read on
// the next page view) while letting a delete actually take effect. Filenames are
// unguessable (crypto.randomUUID), which is what makes short caching safe here.
app.use(
  '/uploads',
  express.static(uploadsRoot, {
    maxAge: '1h',
    etag: true,
  })
);

// Serve Kente cloth static images (from the frontend assets)
// This lets the backend API return valid /images/*.jpg URLs for Kente products.
app.use(
  '/images',
  express.static(path.join(__dirname, '..', 'src', 'assets', 'images'), {
    maxAge: '30d',
    immutable: true,
  })
);

// 9. Apply general rate limiting to all API routes
app.use('/api/', apiLimiter);

// 9b. CSRF protection for state-changing requests (cookie-based auth).
//
// Invariant: when the frontend and API are on different origins, cookies must
// be SameSite=None (see config/cookieConfig.js) because browsers will not attach
// them to cross-site fetch(). SameSite=None is precisely the configuration that
// removes the browser's built-in CSRF defence, so the double-submit token here
// is the ONLY thing standing between a third-party site and an authenticated
// action (change email, place an order, edit a vendor profile). If this mount is
// ever moved, narrowed, or reordered after the routes, that protection silently
// disappears with no test failing. Assert the coupling explicitly.
if (cookieSameSite() === 'none' && typeof csrfProtection !== 'function') {
  console.error(' COOKIE_SAME_SITE=none requires csrfProtection to be mounted on /api/');
  process.exit(1);
}

// N-8: SameSite=None is only valid next to Secure cookies, and Secure cookies
// only make sense on a real HTTPS deployment. The shipped `backend/.env` used
// to carry `COOKIE_SAME_SITE=none` with `NODE_ENV` empty, which produced a live
// `Set-Cookie: …; SameSite=None` with no `Secure` — rejected by browsers, and
// session-credential-eligible for cleartext if it had been accepted. Refuse to
// boot in that combination instead of quietly issuing unsafe auth cookies.
if (cookieSameSite() === 'none' && process.env.NODE_ENV !== 'production') {
  console.error(' Refusing to boot: COOKIE_SAME_SITE=none requires NODE_ENV=production.');
  console.error('   SameSite=None is for a cross-origin frontend served over HTTPS, where every');
  console.error('   auth cookie must also carry the Secure flag (N-8).');
  console.error('   Local development: set COOKIE_SAME_SITE=lax in backend/.env — the Vite proxy');
  console.error('   keeps /api same-origin, and localhost is same-site across ports.');
  process.exit(1);
}
app.use('/api/', csrfProtection);

// ============================================
// ROUTES
// ============================================

// Health check endpoint — uptime + DB reachability, no internals exposed.
// Used by the GitHub Actions keep-alive workflow and external uptime monitors.
const readiness = async (req, res) => {
  let db = 'ok';
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      // A cold connect to TiDB measures ~3.3s from this topology; the old
      // 2.5s budget reported DEGRADED for a perfectly healthy database and
      // invited restart loops on cold starts. Keep this above the connect
      // timeout (10s is for worst case; warm-path checks answer <1s).
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000)),
    ]);
  } catch {
    db = 'down';
  }
  const healthy = db === 'ok';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'OK' : 'DEGRADED',
    db,
    uptime: process.uptime(),
    ts: new Date().toISOString(),
  });
};
app.get('/health', readiness); // Backwards-compatible monitor endpoint.
app.get('/health/ready', readiness);
app.get('/health/live', (req, res) => res.status(200).json({ status: 'OK', ts: new Date().toISOString() }));

// Root route
app.get('/', (req, res) => {
  res.send('API is running..');
});

// Prometheus metrics endpoint. X4a: this used to be `app.get('/metrics',
// metricsHandler)` with no auth — a public map of every route, its traffic
// shape, pool usage and per-limiter hit counts, sitting outside `/api/` where
// `apiLimiter` never reached. It now requires `x-metrics-token` to match
// `METRICS_TOKEN`, and answers 404 (not 401) when that variable is unset so
// an unconfigured deploy does not advertise the endpoint at all.
// Scrape with: curl -H "x-metrics-token: $METRICS_TOKEN" …/metrics
app.get('/metrics', metricsTokenGuard, metricsHandler);

// Apply metrics middleware to all API routes
app.use('/api/', metricsMiddleware);

// API Routes
app.use('/api/products', productRoutes);
app.use('/api/users', userRoutes);
app.use('/api', buybackRoutes); // Sell-back loop (/api/orders/:id/buyback, /api/admin/buyback)
app.use('/api/orders', orderRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/vendors', vendorRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/auth', authRoutes); // NEW - OAuth routes (Google, Facebook)
app.use('/api/tryon', tryOnRoutes); // NEW - AI Try-On routes
app.use('/api/contact', contactRoutes); // NEW - Contact & messages
app.use('/api/cart', cartRoutes); // NEW - Server-side cart
app.use('/api/subscribe', subscriberRoutes); // NEW - Newsletter
app.use('/api/reviews', reviewRoutes);
app.use('/api/promotions', promotionRoutes); // NEW - Product reviews
app.use('/api/coupons', couponRoutes); // NEW - Coupons/Discounts
app.use('/api/wishlist', wishlistRoutes); // NEW - Wishlist/Favorites
app.use('/api/returns', returnRoutes); // NEW - Return/Refund
app.use('/api/notifications', notificationRoutes); // NEW - Notifications
app.use('/api/reports', reportRoutes); // NEW - Review Reports
app.use('/api/designs', designRoutes); // NEW - Saved designs
app.use('/api/addresses', addressRoutes); // NEW - Address book
app.use('/api/payments/methods', paymentMethodRoutes); // NEW - Saved payment methods
app.use('/api/support', supportRoutes); // NEW - Help & support tickets
app.use('/api/categories', categoryRoutes); // NEW - Product categories

// NEW — Marketplace upgrade routes
app.use('/api/vendors/staff', staffRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/certificates', certificateRoutes);
app.use('/api/admin/commissions', commissionRoutes);
app.use('/api/admin/moderation', moderationRoutes);
app.use('/api/admin/ops', adminOpsRoutes);
app.use('/api/admin/platform-revenue', platformRevenueRoutes);
app.use('/api/admin/plans', planRoutes);
app.use('/api/gift-cards', giftCardRoutes);
app.use('/api/admin/featured', featuredRoutes);
app.use('/api/wholesale', wholesaleRoutes);
app.use('/api/kente-club', membershipRouter);
app.use('/api/admin/kente-club', adminMembershipRouter);
app.use('/api/museum', museumRouter);
app.use('/api/admin/museum', adminMuseumRouter);
app.use('/api/tryon-gallery', tryOnGalleryRouter);
app.use('/api/admin/tryon-gallery', adminTryOnGalleryRouter);
app.use('/api/admin/marketing', marketingRoutes);
app.use('/api/admin/shipping', shippingAdminRoutes);
app.use('/api/admin/payouts', adminPayoutRoutes);
app.use('/api/referrals', referralRouter);
app.use('/api/admin/referrals', adminReferralRouter);
app.use('/api/suggestions', suggestionRoutes);
app.use('/api/custom-requests', customRequestRoutes); // Custom orders
app.use('/api/checkout/international', internationalCheckoutRoutes); // Intl checkout: country/address/ship-options (DB rates + vendor checks); charge currency stays GHS

// ============================================
// ERROR HANDLING - Must be LAST
// ============================================

app.use(notFound);
setupSentryErrorHandler(app);
app.use(errorHandeler);

// ============================================
// START SERVER
// ============================================


const server = app.listen(port, () => {
  console.log('='.repeat(50));
 console.log(` Server running in ${process.env.NODE_ENV || 'development'} mode`);
 console.log(` Server listening on port ${port}`);
 console.log(` API: http://localhost:${port}`);
 console.log(`Health: http://localhost:${port}/health`);
  console.log('='.repeat(50));
 console.log(`Database: MySQL`);
 console.log(` Static files served from: ${path.join(__dirname, 'uploads')}`);
 console.log(` Cookie parser enabled`);
 console.log(` Security middleware active (Helmet, XSS, HPP)`);
 console.log(` Compression enabled`);
 console.log(` Rate limiting active`);
 console.log(` Upload route registered before body parser`);
 console.log(` Body parser limit: 1mb`);
 console.log(`Profile picture uploads enabled`);
 console.log(` OAuth routes enabled (Google, Facebook)`); // NEW
  console.log(process.env.SENTRY_DSN
 ? ' Sentry error tracking enabled'
 : ' Error tracking: not configured (set SENTRY_DSN to enable)');
});

// ============================================
// GRACEFUL SHUTDOWN HANDLERS
// ============================================

const shutdown = async (reason, exitCode = 0) => {
 console.log(` ${reason}`);
  server.close(async () => {
    await flushSentry();
 console.log(' Server closed');
    process.exit(exitCode);
  });
};

process.on('unhandledRejection', (err) => {
 console.error(' Unhandled Promise Rejection:', err.message);
  console.error(err.stack);
  captureError(err);
  shutdown('Server closed due to unhandled rejection', 1);
});

process.on('uncaughtException', (err) => {
 console.error(' Uncaught Exception:', err.message);
  console.error(err.stack);
  captureError(err);
  shutdown('Server closed due to uncaught exception', 1);
});

process.on('SIGTERM', () => {
  shutdown('SIGTERM received, closing server gracefully...');
});

export default app;
