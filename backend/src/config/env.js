const path = require('path');
const dotenv = require('dotenv');
const { z } = require('zod');

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  MONGODB_URI: z.string().optional(),

  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
  JWT_ACCESS_EXPIRES: z.string().default('15m'),
  JWT_REFRESH_EXPIRES: z.string().default('7d'),

  COOKIE_SECRET: z.string().min(8).default('dev-cookie-secret-change-me'),
  GUEST_SESSION_COOKIE: z.string().default('guestSessionId'),

  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),

  CLOUDINARY_CLOUD_NAME: z.string().optional().default(''),
  CLOUDINARY_API_KEY: z.string().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().optional().default(''),
  CLOUDINARY_FOLDER: z.string().default('scosha'),

  SMTP_HOST: z.string().optional().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  // Prefer a verified domain address with Resend (not @gmail.com) in production.
  SMTP_FROM: z.string().default('SCOSHA <noreply@scosha.com>'),
  SMTP_REPLY_TO: z.string().optional().default(''),
  // When set, outbound mail uses Resend SMTP automatically (recommended vs Gmail).
  RESEND_API_KEY: z.string().optional().default(''),
  ADMIN_EMAIL: z.string().email().default('admin@scosha.com'),
  EMAIL_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === null || v === '') return true;
      if (typeof v === 'boolean') return v;
      return !['0', 'false', 'no', 'off'].includes(String(v).toLowerCase());
    }),
  SMTP_TIMEOUT_MS: z.coerce.number().int().positive().default(4000),

  STOREFRONT_URL: z.string().url().default('http://localhost:3000'),
  ADMIN_URL: z.string().url().default('http://localhost:3000/admin'),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:5173,http://localhost:5174'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(200),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  OTP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),

  FREE_SHIPPING_THRESHOLD: z.coerce.number().nonnegative().default(150),
  DEFAULT_SHIPPING_CHARGE: z.coerce.number().nonnegative().default(9),
  TAX_RATE: z.coerce.number().nonnegative().default(0),

  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']).optional(),

  /** Perfect Corp / YouCam YCE API (https://yce.perfectcorp.com/ai-api) */
  PERFECT_CORP_API_KEY: z.string().optional().default(''),
  PERFECT_CORP_API_BASE: z
    .string()
    .url()
    .optional()
    .default('https://yce-api-01.makeupar.com'),

  /** Web OAuth client id for Continue with Google. Same value as NEXT_PUBLIC_GOOGLE_CLIENT_ID. */
  GOOGLE_CLIENT_ID: z.string().optional().default(''),

  /** Google Gemini (universal image understanding + specialized analysis + rerank) */
  GEMINI_API_KEY: z.string().optional().default(''),
  // Prefer the reliable lite model first — flash-latest / 3.8 often 503 or hang 25s+.
  GEMINI_MODEL: z.string().optional().default('gemini-3.5-flash-lite'),
  /** Comma-separated models tried in order when the primary returns 429/5xx/404. */
  GEMINI_FALLBACK_MODELS: z
    .string()
    .optional()
    .default('gemini-flash-lite-latest,gemini-flash-latest'),
  /** Include the internal decision trace in API responses (never enable in production). */
  AI_DEBUG_RESPONSE: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (typeof v === 'boolean') return v;
      return ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase());
    }),

  /** Meta Commerce Manager product feed + Catalog API */
  META_CATALOG_FEED_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === null || v === '') return true;
      if (typeof v === 'boolean') return v;
      return !['0', 'false', 'no', 'off'].includes(String(v).toLowerCase());
    }),
  META_CATALOG_FEED_TOKEN: z.string().optional().default(''),
  STORE_URL: z.string().optional().default(''),
  STORE_CURRENCY: z.string().optional().default(''),
  PUBLIC_API_URL: z.string().optional().default(''),
  META_FEED_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  META_APP_ID: z.string().optional().default(''),
  META_APP_SECRET: z.string().optional().default(''),
  META_ACCESS_TOKEN: z.string().optional().default(''),
  META_CATALOG_ID: z.string().optional().default(''),
  /**
   * When true (default) and META_ACCESS_TOKEN + META_CATALOG_ID are set,
   * admin product create/update/archive pushes Catalog Batch API sync immediately.
   */
  META_CATALOG_AUTO_SYNC: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === null || v === '') return true;
      if (typeof v === 'boolean') return v;
      return !['0', 'false', 'no', 'off'].includes(String(v).toLowerCase());
    }),
  META_GRAPH_API_VERSION: z.string().optional().default('v21.0'),
  /** Meta Pixel / Dataset ID for Conversions API (same as NEXT_PUBLIC_META_PIXEL_ID) */
  META_PIXEL_ID: z.string().optional().default(''),
  /** Dedicated CAPI token from Events Manager (falls back to META_ACCESS_TOKEN) */
  META_CAPI_ACCESS_TOKEN: z.string().optional().default(''),
  /** Optional: Events Manager → Test events → "Test server events" code */
  META_CAPI_TEST_EVENT_CODE: z.string().optional().default(''),

  /**
   * Organic Instagram + Facebook Page photo posts when a product goes live.
   * NOT Shops/Catalog — works in Lebanon as normal posts.
   * Token needs: instagram_content_publish, pages_manage_posts
   */
  META_ORGANIC_AUTO_POST_ENABLED: z
    .union([z.boolean(), z.string()])
    .optional()
    .transform((v) => {
      if (v === undefined || v === null || v === '') return false;
      if (typeof v === 'boolean') return v;
      return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
    }),
  META_IG_USER_ID: z.string().optional().default(''),
  META_PAGE_ID: z.string().optional().default(''),
  /** Prefer Page access token; falls back to META_PAGE_ACCESS_TOKEN then META_ACCESS_TOKEN */
  META_ORGANIC_ACCESS_TOKEN: z.string().optional().default(''),
  META_PAGE_ACCESS_TOKEN: z.string().optional().default(''),
  /** Max organic photo posts per UTC day (queue drain). Default 50. */
  META_ORGANIC_DAILY_LIMIT: z.coerce.number().int().positive().max(100).default(50),
  /** Delay between posts inside a batch (ms). Default 45000. */
  META_ORGANIC_POST_GAP_MS: z.coerce.number().int().nonnegative().default(45000),
  /** UTC hour (0–23) when the daily batch may start. Default 8. */
  META_ORGANIC_POST_HOUR_UTC: z.coerce.number().int().min(0).max(23).default(8),

  /** Twilio SMS for phone OTP (optional — phone signup/COD verification requires these in production) */
  TWILIO_ACCOUNT_SID: z.string().optional().default(''),
  TWILIO_AUTH_TOKEN: z.string().optional().default(''),
  TWILIO_FROM_NUMBER: z.string().optional().default(''),

  /** Localhost WhatsApp notifier (Baileys). Optional: order alerts skip cleanly when unset. */
  WHATSAPP_NOTIFIER_URL: z.string().optional().default('http://127.0.0.1:5055'),
  WHATSAPP_NOTIFIER_SECRET: z.string().optional().default(''),
  WHATSAPP_NOTIFIER_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const data = parsed.data;

const env = {
  ...data,
  isDev: data.NODE_ENV === 'development',
  isProd: data.NODE_ENV === 'production',
  isTest: data.NODE_ENV === 'test',
  corsOrigins: data.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};

module.exports = { env };
