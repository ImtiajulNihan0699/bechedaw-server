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

section('Production accepts localhost');
{
  // The backend is deployable on its own, before any frontend exists, so a
  // loopback frontend URL must not stop it from starting.
  const local = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'http://localhost:3000' });
  check('production accepts a localhost CLIENT_URL',
    local.ok === true, local.error || '');
  check('a localhost CLIENT_URL still drives the CORS allowlist',
    JSON.stringify(local.allowedOrigins) === JSON.stringify(['http://localhost:3000']),
    JSON.stringify(local.allowedOrigins));
  check('a localhost BETTER_AUTH_URL is derived from it',
    local.betterAuthUrl === 'http://localhost:3000', local.betterAuthUrl);
  check('a localhost JWKS URL is derived from it',
    local.jwksUrl === 'http://localhost:3000/api/auth/jwks', local.jwksUrl);

  const loopback = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'http://127.0.0.1:3000' });
  check('production accepts a 127.0.0.1 CLIENT_URL', loopback.ok === true, loopback.error || '');

  const explicitLocalAuth = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'http://localhost:3000',
    BETTER_AUTH_URL: 'http://localhost:3000',
    BETTER_AUTH_JWKS_URL: 'http://127.0.0.1:3000/api/auth/jwks',
  });
  check('production accepts localhost for all three URL settings at once',
    explicitLocalAuth.ok === true, explicitLocalAuth.error || '');

  const mixed = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com,http://localhost:3000',
  });
  check('a deployed origin and a localhost origin can be allowed together',
    mixed.ok === true
      && JSON.stringify(mixed.allowedOrigins)
        === JSON.stringify(['https://bechedaw.example.com', 'http://localhost:3000']),
    mixed.error || JSON.stringify(mixed.allowedOrigins));
}

section('Production still rejects missing and malformed values');
{
  const missing = loadEnv({ NODE_ENV: 'production' });
  check('production refuses to start without CLIENT_URL',
    missing.ok === false && /CLIENT_URL is not set/.test(missing.error || ''),
    missing.error || 'no error thrown');

  const noScheme = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'bechedaw.example.com' });
  check('production refuses a CLIENT_URL with no scheme',
    noScheme.ok === false && /CLIENT_URL is not a valid http\(s\) URL/.test(noScheme.error || ''),
    noScheme.error || 'no error thrown');

  const wrongScheme = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'ftp://bechedaw.example.com' });
  check('production refuses a non-http scheme',
    wrongScheme.ok === false, wrongScheme.error || 'no error thrown');

  const nonsense = loadEnv({ NODE_ENV: 'production', CLIENT_URL: 'not a url at all' });
  check('production refuses an unparseable CLIENT_URL',
    nonsense.ok === false, nonsense.error || 'no error thrown');

  const badInList = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com,bechedaw.example.com',
  });
  check('production refuses a malformed origin hidden in a comma list',
    badInList.ok === false, badInList.error || 'no error thrown');

  const badAuth = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com',
    BETTER_AUTH_URL: 'auth.bechedaw.example.com',
  });
  check('production refuses a malformed BETTER_AUTH_URL',
    badAuth.ok === false && /BETTER_AUTH_URL is not a valid http\(s\) URL/.test(badAuth.error || ''),
    badAuth.error || 'no error thrown');

  const badJwks = loadEnv({
    NODE_ENV: 'production',
    CLIENT_URL: 'https://bechedaw.example.com',
    BETTER_AUTH_JWKS_URL: 'wss://bechedaw.example.com/jwks',
  });
  check('production refuses a malformed BETTER_AUTH_JWKS_URL',
    badJwks.ok === false, badJwks.error || 'no error thrown');

  check('the error names the variable without printing its value',
    /CLIENT_URL/.test(noScheme.error || '') && !/bechedaw\.example\.com/.test(noScheme.error || ''),
    noScheme.error || '');
}

section('Development is unchanged by malformed values');
{
  const bad = loadEnv({ NODE_ENV: 'development', CLIENT_URL: 'not a url at all' });
  check('development warns instead of refusing to start', bad.ok === true, bad.error || '');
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
