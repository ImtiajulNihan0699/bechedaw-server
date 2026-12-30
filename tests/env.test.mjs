/**
 * Configuration tests for src/config/env.js.
 *
 * Each case loads the module in a fresh child process, because env.js reads
 * process.env once at import time. No database, network or Stripe call is
 * involved.
 *
 *   node tests/env.test.mjs
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n--- ${title} ---`);
}

/**
 * Loads env.js with the given environment and reports what it produced.
 * Returns { ok, env, error }. Unset a variable by passing null.
 */
function loadEnv(overrides) {
  const script = `
    import { env, checkEnv } from './src/config/env.js';
    let error = null;
    try { checkEnv(); } catch (e) { error = e.message; }
    process.stdout.write(JSON.stringify({
      ok: error === null,
      error,
      clientUrl: env.clientUrl,
      allowedOrigins: env.allowedOrigins,
      betterAuthUrl: env.betterAuthUrl,
      jwksUrl: env.jwksUrl,
    }));
  `;

  const childEnv = { ...process.env };
  // Point dotenv at a file that does not exist, so the child loads no .env at
  // all. Otherwise these cases would pass or fail depending on what the
  // developer happens to have configured locally: a real CLIENT_URL in .env
  // would mask the "not set" case entirely.
  childEnv.DOTENV_CONFIG_PATH = path.join(process.cwd(), 'tests', '.env.absent');
  for (const key of ['CLIENT_URL', 'BETTER_AUTH_URL', 'BETTER_AUTH_JWKS_URL', 'NODE_ENV']) {
    delete childEnv[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) delete childEnv[key];
    else childEnv[key] = value;
  }

  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: childEnv,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(stdout);
}

section('Local development still works');
{
  const result = loadEnv({ NODE_ENV: 'development' });
  check('development falls back to the localhost frontend',
    result.clientUrl === 'http://localhost:3000', result.clientUrl);
  check('development start is not blocked by the localhost default',
    result.ok === true, result.error || '');
  check('JWKS URL is derived from the localhost default',
    result.jwksUrl === 'http://localhost:3000/api/auth/jwks', result.jwksUrl);
}

section('Production rejects localhost');
{
  const missing = loadEnv({ NODE_ENV: 'production' });
  check('production refuses to start without CLIENT_URL',
    missing.ok === false && /CLIENT_URL is not set/.test(missing.error || ''), missing.error || 'no error thrown');

  const local = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'http://localhost:3000' });
  check('production refuses a localhost CLIENT_URL',
    local.ok === false && /CLIENT_URL points at a local address/.test(local.error || ''),
    local.error || 'no error thrown');

  const loopback = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'http://127.0.0.1:3000' });
  check('production refuses a 127.0.0.1 CLIENT_URL',
    loopback.ok === false, loopback.error || 'no error thrown');

  const mixed = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com,http://localhost:3000',
  });
  check('production refuses a localhost origin hidden in a comma list',
    mixed.ok === false, mixed.error || 'no error thrown');

  const localAuth = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com',
    BETTER_AUTH_URL: 'http://localhost:3000',
  });
  check('production refuses a localhost BETTER_AUTH_URL',
    localAuth.ok === false && /BETTER_AUTH_URL points at a local address/.test(localAuth.error || ''),
    localAuth.error || 'no error thrown');

  const localJwks = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com',
    BETTER_AUTH_JWKS_URL: 'http://127.0.0.1:4555/jwks',
  });
  check('production refuses a localhost BETTER_AUTH_JWKS_URL',
    localJwks.ok === false, localJwks.error || 'no error thrown');

  check('the production error never prints a variable value',
    !/localhost|127\.0\.0\.1/.test(local.error || ''), local.error || '');
}

section('Production accepts the deployed frontend');
{
  const result = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'https://bechedaw.example.com' });
  check('a deployed https origin starts cleanly', result.ok === true, result.error || '');
  check('CORS allows exactly the deployed origin',
    JSON.stringify(result.allowedOrigins) === JSON.stringify(['https://bechedaw.example.com']),
    JSON.stringify(result.allowedOrigins));
  check('JWKS URL is derived from the deployed frontend',
    result.jwksUrl === 'https://bechedaw.example.com/api/auth/jwks', result.jwksUrl);
}

section('URL normalisation');
{
  const slash = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'https://bechedaw.example.com/' });
  check('a trailing slash is stripped so the Origin header still matches',
    JSON.stringify(slash.allowedOrigins) === JSON.stringify(['https://bechedaw.example.com']),
    JSON.stringify(slash.allowedOrigins));
  check('a trailing slash does not produce a double slash in the JWKS URL',
    slash.jwksUrl === 'https://bechedaw.example.com/api/auth/jwks', slash.jwksUrl);

  const list = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com, https://www.bechedaw.example.com/',
  });
  check('several origins are accepted and trimmed',
    JSON.stringify(list.allowedOrigins)
      === JSON.stringify(['https://bechedaw.example.com', 'https://www.bechedaw.example.com']),
    JSON.stringify(list.allowedOrigins));
}

section('Authentication URL precedence');
{
  const separate = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com',
    BETTER_AUTH_URL: 'https://auth.bechedaw.example.com',
  });
  check('BETTER_AUTH_URL overrides CLIENT_URL for JWKS discovery',
    separate.jwksUrl === 'https://auth.bechedaw.example.com/api/auth/jwks', separate.jwksUrl);
  check('an auth host on another domain is not added to the CORS allowlist',
    !separate.allowedOrigins.includes('https://auth.bechedaw.example.com'),
    JSON.stringify(separate.allowedOrigins));

  const explicit = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com',
    BETTER_AUTH_JWKS_URL: 'https://auth.bechedaw.example.com/custom/jwks',
  });
  check('an explicit BETTER_AUTH_JWKS_URL wins over the derived one',
    explicit.jwksUrl === 'https://auth.bechedaw.example.com/custom/jwks', explicit.jwksUrl);
}

console.log(`\n---------------------------------------------`);
console.log(`  Passed: ${passed}   Failed: ${failed}`);
if (failed > 0) {
  console.log(`\n  Failing checks:`);
  for (const failure of failures) console.log(`   - ${failure}`);
}
console.log(`---------------------------------------------\n`);

process.exit(failed > 0 ? 1 : 0);
