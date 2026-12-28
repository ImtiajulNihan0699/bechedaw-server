import 'dotenv/config.js';

/**
 * Reads an environment variable, falling back to a default.
 * Empty strings are treated as "not set" so a blank line in .env
 * behaves the same as a missing line.
 */
function read(name, fallback = '') {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') return fallback;
  return value.trim();
}

const clientUrl = read('CLIENT_URL', 'http://localhost:3000');
const betterAuthUrl = read('BETTER_AUTH_URL', clientUrl);

export const env = {
  port: Number(read('PORT', '5000')),
  nodeEnv: read('NODE_ENV', 'development'),
  isProduction: read('NODE_ENV', 'development') === 'production',

  // Database
  mongodbUri: read('MONGODB_URI'),
  dbUsername: read('DB_USERNAME'),
  dbPassword: read('DB_PASSWORD'),
  dbName: read('DB_NAME', 'bechedaw_db'),

  // Frontend. CLIENT_URL may hold several comma-separated origins.
  clientUrl,
  allowedOrigins: clientUrl
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),

  // Better Auth JWT verification
  betterAuthUrl,
  jwksUrl: read('BETTER_AUTH_JWKS_URL', `${betterAuthUrl}/api/auth/jwks`),
  jwtIssuer: read('JWT_ISSUER'),
  jwtAudience: read('JWT_AUDIENCE'),

  // Stripe
  stripeSecretKey: read('STRIPE_SECRET_KEY'),
  currency: read('CURRENCY', 'bdt').toLowerCase(),

  // Gemini
  geminiApiKey: read('GEMINI_API_KEY'),
  geminiModel: read('GEMINI_MODEL', 'gemini-2.5-flash'),
};

/**
 * Warns on startup about anything missing, so a misconfigured deployment is
 * obvious in the logs instead of failing later on a random request.
 * Only variable names are ever printed, never values.
 */
export function checkEnv() {
  const missing = [];

  if (!env.mongodbUri) {
    if (!env.dbUsername) missing.push('DB_USERNAME');
    if (!env.dbPassword) missing.push('DB_PASSWORD');
  }
  if (!env.stripeSecretKey) missing.push('STRIPE_SECRET_KEY (payments will be unavailable)');
  if (!env.geminiApiKey) missing.push('GEMINI_API_KEY (assistant will be unavailable)');

  if (missing.length > 0) {
    console.warn('Missing environment variables:', missing.join(', '));
  }
}
