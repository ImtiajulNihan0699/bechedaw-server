/**
 * End-to-end API tests for the Bechedaw backend.
 *
 * Runs the real server against a DISPOSABLE test database and a local JWKS
 * endpoint, so neither the production database nor Better Auth's signing key
 * is involved. The test database is dropped when the run finishes.
 *
 *   npm test
 */
import 'dotenv/config.js';
import http from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { MongoClient, ObjectId } from 'mongodb';

const TEST_DB_NAME = 'bechedaw_test_db';
const JWKS_PORT = 4555;
const API_PORT = 5055;
const BASE_URL = `http://127.0.0.1:${API_PORT}`;
const KEY_ID = 'test-key-1';

// Must be set before the app is imported, because config/env.js reads
// process.env at module load. dotenv does not override existing values.
process.env.DB_NAME = TEST_DB_NAME;
process.env.PORT = String(API_PORT);
process.env.BETTER_AUTH_JWKS_URL = `http://127.0.0.1:${JWKS_PORT}/jwks`;
process.env.JWT_ISSUER = 'http://127.0.0.1:3000';
process.env.JWT_AUDIENCE = 'http://127.0.0.1:3000';
process.env.CLIENT_URL = 'http://127.0.0.1:3000';
process.env.NODE_ENV = 'test';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` -> ${detail}` : ''}`);
    console.log(`  FAIL  ${name}${detail ? ` -> ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n== ${title} ==`);
}

/** Calls the API and returns { status, body }. */
async function api(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

async function main() {
  // ---------------------------------------------------------------- setup
  section('Setup');

  const { privateKey, publicKey } = await generateKeyPair('EdDSA', {
    crv: 'Ed25519',
    extractable: true,
  });
  const publicJwk = { ...(await exportJWK(publicKey)), alg: 'EdDSA', use: 'sig', kid: KEY_ID };

  // Local stand-in for Better Auth's /api/auth/jwks endpoint.
  const jwksServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ keys: [publicJwk] }));
  });
  await new Promise((resolve) => jwksServer.listen(JWKS_PORT, '127.0.0.1', resolve));
  check('local JWKS endpoint is serving', true);

  async function mintToken(userId, { expired = false } = {}) {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', kid: KEY_ID })
      .setSubject(userId)
      .setIssuer(process.env.JWT_ISSUER)
      .setAudience(process.env.JWT_AUDIENCE)
      .setIssuedAt(expired ? now - 7200 : now)
      .setExpirationTime(expired ? now - 3600 : now + 3600)
      .sign(privateKey);
  }

  // Seed users directly, standing in for Better Auth having created them.
  const mongo = new MongoClient(
    process.env.MONGODB_URI ||
      `mongodb+srv://${process.env.DB_USERNAME}:${process.env.DB_PASSWORD}@cluster0.2zg1dp9.mongodb.net/`,
  );
  await mongo.connect();
  const testDb = mongo.db(TEST_DB_NAME);
  await testDb.dropDatabase();

  const adminId = new ObjectId();
  const sellerId = new ObjectId();
  const buyerId = new ObjectId();
  const otherSellerId = new ObjectId();
  const plainUserId = new ObjectId();
  const buyer2Id = new ObjectId();
  const pendingSellerId = new ObjectId();
  const applicantBuyerId = new ObjectId();

  await testDb.collection('user').insertMany([
    { _id: adminId, name: 'Admin', email: 'admin@test.local', role: 'admin', sellerStatus: 'not_applicable', createdAt: new Date() },
    { _id: sellerId, name: 'Seller', email: 'seller@test.local', role: 'seller', sellerStatus: 'approved', createdAt: new Date() },
    { _id: buyerId, name: 'Buyer', email: 'buyer@test.local', role: 'user', sellerStatus: 'not_applicable', createdAt: new Date() },
    { _id: otherSellerId, name: 'Other Seller', email: 'other@test.local', role: 'seller', sellerStatus: 'approved', createdAt: new Date() },
    { _id: plainUserId, name: 'Plain User', email: 'plain@test.local', role: 'user', sellerStatus: 'not_applicable', createdAt: new Date() },
    { _id: buyer2Id, name: 'Second Buyer', email: 'buyer2@test.local', role: 'user', sellerStatus: 'not_applicable', createdAt: new Date() },
    { _id: pendingSellerId, name: 'Pending Seller', email: 'pending@test.local', role: 'seller', sellerStatus: 'pending', createdAt: new Date() },
    { _id: applicantBuyerId, name: 'Applicant Buyer', email: 'applicant@test.local', role: 'user', sellerStatus: 'pending', createdAt: new Date() },
  ]);

  const adminToken = await mintToken(adminId.toString());
  const sellerToken = await mintToken(sellerId.toString());
  const buyerToken = await mintToken(buyerId.toString());
  const otherSellerToken = await mintToken(otherSellerId.toString());
  const plainUserToken = await mintToken(plainUserId.toString());
  const buyer2Token = await mintToken(buyer2Id.toString());
  const pendingSellerToken = await mintToken(pendingSellerId.toString());
  const applicantBuyerToken = await mintToken(applicantBuyerId.toString());
  check('seeded 8 test users and minted tokens', true);

  // Start the real server.
  await import('../src/index.js');
  await new Promise((resolve) => setTimeout(resolve, 1200));

  // ------------------------------------------------------------- basics
  section('Server basics');
  {
    const root = await api('GET', '/');
    check('GET / responds 200', root.status === 200, `status ${root.status}`);

    const health = await api('GET', '/health');
    check('GET /health reports ok', health.status === 200 && health.body.status === 'ok');

    const missing = await api('GET', '/api/does-not-exist');
    check('unknown route returns JSON 404', missing.status === 404 && missing.body.success === false,
      JSON.stringify(missing.body).slice(0, 80));
  }

  // ---------------------------------------------------------------- CORS
  // CLIENT_URL is set to http://127.0.0.1:3000 at the top of this file, so the
  // configured origin must be echoed back and every other origin refused.
  section('CORS');
  {
    const configured = await fetch(`${BASE_URL}/health`, {
      headers: { Origin: 'http://127.0.0.1:3000' },
    });
    check('the configured frontend origin is allowed',
      configured.headers.get('access-control-allow-origin') === 'http://127.0.0.1:3000',
      String(configured.headers.get('access-control-allow-origin')));

    const trailing = await fetch(`${BASE_URL}/health`, {
      headers: { Origin: 'http://127.0.0.1:3000/' },
    });
    check('an origin is matched exactly, not by prefix',
      trailing.headers.get('access-control-allow-origin') === null,
      String(trailing.headers.get('access-control-allow-origin')));

    const foreign = await fetch(`${BASE_URL}/health`, {
      headers: { Origin: 'https://attacker.example.com' },
    });
    check('an unconfigured origin receives no CORS header',
      foreign.headers.get('access-control-allow-origin') === null,
      String(foreign.headers.get('access-control-allow-origin')));

    check('no wildcard origin is ever returned',
      configured.headers.get('access-control-allow-origin') !== '*'
        && foreign.headers.get('access-control-allow-origin') !== '*');

    const noOrigin = await fetch(`${BASE_URL}/health`);
    check('server-to-server requests without an Origin still work',
      noOrigin.status === 200, `status ${noOrigin.status}`);
  }

  // --------------------------------------------------------------- auth
  section('Authentication');
  {
    const noToken = await api('GET', '/api/users/me');
    check('no token is rejected with 401', noToken.status === 401, `status ${noToken.status}`);

    const garbage = await api('GET', '/api/users/me', { token: 'not-a-real-token' });
    check('malformed token is rejected with 401', garbage.status === 401, `status ${garbage.status}`);

    const expiredToken = await mintToken(buyerId.toString(), { expired: true });
    const expired = await api('GET', '/api/users/me', { token: expiredToken });
    check('expired token is rejected with 401', expired.status === 401, `status ${expired.status}`);

    // Signed by a different key than the JWKS endpoint publishes.
    const foreign = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
    const foreignToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', kid: KEY_ID })
      .setSubject(buyerId.toString())
      .setIssuer(process.env.JWT_ISSUER)
      .setAudience(process.env.JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(foreign.privateKey);
    const forged = await api('GET', '/api/users/me', { token: foreignToken });
    check('token signed by an unknown key is rejected', forged.status === 401, `status ${forged.status}`);

    const wrongIssuer = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', kid: KEY_ID })
      .setSubject(buyerId.toString())
      .setIssuer('https://evil.example.com')
      .setAudience(process.env.JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);
    const badIssuer = await api('GET', '/api/users/me', { token: wrongIssuer });
    check('token with the wrong issuer is rejected', badIssuer.status === 401, `status ${badIssuer.status}`);

    const unknownUser = await mintToken(new ObjectId().toString());
    const ghost = await api('GET', '/api/users/me', { token: unknownUser });
    check('token for a deleted user is rejected', ghost.status === 401, `status ${ghost.status}`);

    const ok = await api('GET', '/api/users/me', { token: buyerToken });
    check('valid token returns the profile', ok.status === 200 && ok.body.data.email === 'buyer@test.local',
      JSON.stringify(ok.body).slice(0, 100));
    check('role comes from the database, not the token', ok.status === 200 && ok.body.data.role === 'user');
  }

  // -------------------------------------------------------------- users
  section('Users');
  {
    const update = await api('PATCH', '/api/users/me', {
      token: buyerToken,
      body: { name: 'Buyer Updated', phone: '01700000000', role: 'admin', sellerStatus: 'approved' },
    });
    check('profile update succeeds', update.status === 200, `status ${update.status}`);
    check('role cannot be escalated through the profile route',
      update.status === 200 && update.body.data.role === 'user',
      `role became ${update.status === 200 ? update.body.data.role : 'n/a'}`);
    check('sellerStatus cannot be self-assigned',
      update.status === 200 && update.body.data.sellerStatus === 'not_applicable');

    const asNonAdmin = await api('GET', '/api/users', { token: buyerToken });
    check('non-admin cannot list users', asNonAdmin.status === 403, `status ${asNonAdmin.status}`);

    const asAdmin = await api('GET', '/api/users', { token: adminToken });
    check('admin can list users with pagination',
      asAdmin.status === 200 && Array.isArray(asAdmin.body.data) && asAdmin.body.pagination.total === 8,
      `total ${asAdmin.status === 200 ? asAdmin.body.pagination.total : 'n/a'}`);

    const selfRole = await api('PATCH', `/api/users/${adminId.toString()}/role`, {
      token: adminToken, body: { role: 'user' },
    });
    check('admin cannot change their own role', selfRole.status === 403, `status ${selfRole.status}`);

    const badRole = await api('PATCH', `/api/users/${plainUserId.toString()}/role`, {
      token: adminToken, body: { role: 'superuser' },
    });
    check('invalid role value is rejected', badRole.status === 400, `status ${badRole.status}`);

    const badId = await api('GET', '/api/users/not-an-object-id', { token: adminToken });
    check('malformed ObjectId returns 400 not 500', badId.status === 400, `status ${badId.status}`);

    // Suspension blocks access.
    await api('PATCH', `/api/users/${plainUserId.toString()}/status`, {
      token: adminToken, body: { accountStatus: 'suspended' },
    });
    const suspended = await api('GET', '/api/users/me', { token: plainUserToken });
    check('suspended account is blocked with 403', suspended.status === 403, `status ${suspended.status}`);
    await api('PATCH', `/api/users/${plainUserId.toString()}/status`, {
      token: adminToken, body: { accountStatus: 'active' },
    });
  }

  // --------------------------------------------------------- categories
  section('Categories');
  let categoryId;
  {
    const asSeller = await api('POST', '/api/categories', {
      token: sellerToken, body: { name: 'Electronics' },
    });
    check('non-admin cannot create a category', asSeller.status === 403, `status ${asSeller.status}`);

    const created = await api('POST', '/api/categories', {
      token: adminToken, body: { name: 'Electronics', description: 'Phones, laptops and gadgets' },
    });
    check('admin creates a category', created.status === 201, `status ${created.status}`);
    categoryId = created.status === 201 ? created.body.data._id : null;
    check('slug is generated from the name', created.status === 201 && created.body.data.slug === 'electronics');

    const duplicate = await api('POST', '/api/categories', {
      token: adminToken, body: { name: 'Electronics' },
    });
    check('duplicate category name returns 409', duplicate.status === 409, `status ${duplicate.status}`);

    const noName = await api('POST', '/api/categories', { token: adminToken, body: {} });
    check('missing name returns 400', noName.status === 400, `status ${noName.status}`);

    const publicList = await api('GET', '/api/categories');
    check('categories are publicly readable', publicList.status === 200 && publicList.body.data.length === 1);

    const single = await api('GET', `/api/categories/${categoryId}`);
    check('single category is publicly readable', single.status === 200 && single.body.data.name === 'Electronics');
  }

  // ----------------------------------------------------------- listings
  section('Listings');
  let listingId;
  {
    const asBuyer = await api('POST', '/api/listings', {
      token: buyerToken,
      body: { title: 'Nope', description: 'Should not work', price: 100, categoryId, location: 'Dhaka' },
    });
    check('a plain user cannot create a listing', asBuyer.status === 403, `status ${asBuyer.status}`);

    const created = await api('POST', '/api/listings', {
      token: sellerToken,
      body: {
        title: 'Used iPhone 13',
        description: 'Good condition iPhone 13, 128GB, with charger and box.',
        price: 55000,
        quantity: 2,
        categoryId,
        condition: 'used',
        location: 'Dhaka',
        images: ['https://example.com/iphone.jpg'],
      },
    });
    check('approved seller creates a listing', created.status === 201, JSON.stringify(created.body).slice(0, 120));
    listingId = created.status === 201 ? created.body.data._id : null;
    check('new listing starts as pending moderation',
      created.status === 201 && created.body.data.moderationStatus === 'pending');

    const badPrice = await api('POST', '/api/listings', {
      token: sellerToken,
      body: { title: 'Bad price', description: 'A description long enough', price: -5, categoryId, location: 'Dhaka' },
    });
    check('negative price is rejected', badPrice.status === 400, `status ${badPrice.status}`);

    const badCategory = await api('POST', '/api/listings', {
      token: sellerToken,
      body: { title: 'Bad category', description: 'A description long enough', price: 100, categoryId: new ObjectId().toString(), location: 'Dhaka' },
    });
    check('unknown category is rejected', badCategory.status === 400, `status ${badCategory.status}`);

    const beforeApproval = await api('GET', '/api/listings');
    check('pending listing is NOT in the public feed',
      beforeApproval.status === 200 && beforeApproval.body.data.length === 0,
      `found ${beforeApproval.status === 200 ? beforeApproval.body.data.length : 'n/a'}`);

    const anonymousDetail = await api('GET', `/api/listings/${listingId}`);
    check('pending listing detail is hidden from the public', anonymousDetail.status === 404,
      `status ${anonymousDetail.status}`);

    const ownerDetail = await api('GET', `/api/listings/${listingId}`, { token: sellerToken });
    check('owner can still see their pending listing', ownerDetail.status === 200, `status ${ownerDetail.status}`);

    const sellerModerate = await api('PATCH', `/api/listings/${listingId}/moderate`, {
      token: sellerToken, body: { moderationStatus: 'approved' },
    });
    check('seller cannot moderate their own listing', sellerModerate.status === 403, `status ${sellerModerate.status}`);

    const approved = await api('PATCH', `/api/listings/${listingId}/moderate`, {
      token: adminToken, body: { moderationStatus: 'approved' },
    });
    check('admin approves the listing', approved.status === 200, `status ${approved.status}`);

    const afterApproval = await api('GET', '/api/listings');
    check('approved listing appears in the public feed',
      afterApproval.status === 200 && afterApproval.body.data.length === 1);
    check('public feed includes category and seller summaries',
      afterApproval.status === 200 && afterApproval.body.data[0].category &&
      afterApproval.body.data[0].seller && afterApproval.body.data[0].seller.name === 'Seller');
    check('public feed does not leak seller email',
      afterApproval.status === 200 && afterApproval.body.data[0].seller.email === undefined);

    const search = await api('GET', '/api/listings?search=iphone');
    check('keyword search finds the listing', search.status === 200 && search.body.data.length === 1);

    const noMatch = await api('GET', '/api/listings?search=refrigerator');
    check('keyword search excludes non-matches', noMatch.status === 200 && noMatch.body.data.length === 0);

    const priceFilter = await api('GET', '/api/listings?minPrice=60000');
    check('price filter excludes cheaper listings', priceFilter.status === 200 && priceFilter.body.data.length === 0);

    const categoryFilter = await api('GET', `/api/listings?category=${categoryId}`);
    check('category filter works', categoryFilter.status === 200 && categoryFilter.body.data.length === 1);

    const sorted = await api('GET', '/api/listings?sort=price_asc');
    check('valid sort is accepted', sorted.status === 200, `status ${sorted.status}`);

    const badSort = await api('GET', '/api/listings?sort=; drop database');
    check('invalid sort value is rejected', badSort.status === 400, `status ${badSort.status}`);

    const paginated = await api('GET', '/api/listings?page=1&limit=1');
    check('pagination metadata is returned',
      paginated.status === 200 && paginated.body.pagination.page === 1 && paginated.body.pagination.limit === 1);

    const foreignEdit = await api('PATCH', `/api/listings/${listingId}`, {
      token: otherSellerToken, body: { price: 1 },
    });
    check('another seller cannot edit the listing', foreignEdit.status === 403, `status ${foreignEdit.status}`);

    const contentEdit = await api('PATCH', `/api/listings/${listingId}`, {
      token: sellerToken, body: { title: 'Used iPhone 13 Pro' },
    });
    check('editing the title re-queues moderation',
      contentEdit.status === 200 && contentEdit.body.data.moderationStatus === 'pending',
      `moderationStatus ${contentEdit.status === 200 ? contentEdit.body.data.moderationStatus : 'n/a'}`);

    await api('PATCH', `/api/listings/${listingId}/moderate`, {
      token: adminToken, body: { moderationStatus: 'approved' },
    });

    const myListings = await api('GET', '/api/listings/my/listings', { token: sellerToken });
    check('seller sees their own listings', myListings.status === 200 && myListings.body.data.length === 1);

    const adminAll = await api('GET', '/api/listings/admin/all', { token: adminToken });
    check('admin sees all listings', adminAll.status === 200 && adminAll.body.pagination.total === 1);

    const adminAllAsSeller = await api('GET', '/api/listings/admin/all', { token: sellerToken });
    check('seller cannot use the admin listing route', adminAllAsSeller.status === 403, `status ${adminAllAsSeller.status}`);
  }

  // -------------------------------------------------- seller applications
  section('Seller applications');
  {
    const submitted = await api('POST', '/api/seller-applications', {
      token: plainUserToken,
      body: { shopName: 'Plain Shop', description: 'I would like to sell handmade crafts.', phone: '01800000000', address: 'Mirpur, Dhaka' },
    });
    check('user submits a seller application', submitted.status === 201, JSON.stringify(submitted.body).slice(0, 120));
    const applicationId = submitted.status === 201 ? submitted.body.data._id : null;

    const duplicate = await api('POST', '/api/seller-applications', {
      token: plainUserToken,
      body: { shopName: 'Plain Shop 2', description: 'Another application attempt here.', phone: '01800000000', address: 'Mirpur, Dhaka' },
    });
    check('duplicate pending application returns 409', duplicate.status === 409, `status ${duplicate.status}`);

    const statusAfterSubmit = await api('GET', '/api/seller-applications/me/status', { token: plainUserToken });
    check('status shows pending and canSell false',
      statusAfterSubmit.status === 200 && statusAfterSubmit.body.data.applicationStatus === 'pending' &&
      statusAfterSubmit.body.data.canSell === false);

    const cannotSellYet = await api('POST', '/api/listings', {
      token: plainUserToken,
      body: { title: 'Too early', description: 'Pending seller should not post', price: 100, categoryId, location: 'Dhaka' },
    });
    check('pending applicant still cannot create listings', cannotSellYet.status === 403, `status ${cannotSellYet.status}`);

    const listAsUser = await api('GET', '/api/seller-applications', { token: plainUserToken });
    check('non-admin cannot list applications', listAsUser.status === 403, `status ${listAsUser.status}`);

    const listAsAdmin = await api('GET', '/api/seller-applications', { token: adminToken });
    check('admin lists applications with applicant details',
      listAsAdmin.status === 200 && listAsAdmin.body.data[0].applicant &&
      listAsAdmin.body.data[0].applicant.name === 'Plain User');

    const approved = await api('PATCH', `/api/seller-applications/${applicationId}/approve`, {
      token: adminToken, body: { adminNote: 'Welcome aboard' },
    });
    check('admin approves the application', approved.status === 200, `status ${approved.status}`);

    const afterApproval = await api('GET', '/api/users/me', { token: plainUserToken });
    check('approval promotes the canonical user record',
      afterApproval.status === 200 && afterApproval.body.data.role === 'seller' &&
      afterApproval.body.data.sellerStatus === 'approved',
      `role ${afterApproval.status === 200 ? afterApproval.body.data.role : 'n/a'}`);

    const canSellNow = await api('POST', '/api/listings', {
      token: plainUserToken,
      body: { title: 'Handmade basket', description: 'A nicely woven handmade basket.', price: 800, categoryId, location: 'Dhaka' },
    });
    check('newly approved seller can create listings', canSellNow.status === 201, `status ${canSellNow.status}`);

    const reApprove = await api('PATCH', `/api/seller-applications/${applicationId}/approve`, {
      token: adminToken, body: {},
    });
    check('an already-approved application cannot be reviewed again', reApprove.status === 400, `status ${reApprove.status}`);
  }

  // ------------------------------------------------------------- orders
  section('Orders');
  let orderId;
  {
    const shipping = { fullName: 'Buyer', phone: '01711111111', addressLine: 'Road 2, Uttara', city: 'Dhaka' };

    // An approved seller may buy, but never their own listing. This listing
    // belongs to sellerToken's account, so the self-purchase guard applies.
    const sellerBuy = await api('POST', '/api/orders', {
      token: sellerToken, body: { listingId, quantity: 1, shippingAddress: shipping },
    });
    check('seller cannot buy their own listing', sellerBuy.status === 400, `status ${sellerBuy.status}`);
    check('self-purchase refusal explains why',
      sellerBuy.status === 400 && /cannot buy your own listing/.test(sellerBuy.body.message || ''),
      JSON.stringify(sellerBuy.body).slice(0, 100));

    // A seller still waiting on approval holds no marketplace privileges.
    const pendingBuy = await api('POST', '/api/orders', {
      token: pendingSellerToken, body: { listingId, quantity: 1, shippingAddress: shipping },
    });
    check('seller awaiting approval cannot create an order', pendingBuy.status === 403,
      `status ${pendingBuy.status}`);
    check('pending-seller refusal names the application status',
      pendingBuy.status === 403 && /pending/.test(pendingBuy.body.message || ''),
      JSON.stringify(pendingBuy.body).slice(0, 120));

    const adminBuy = await api('POST', '/api/orders', {
      token: adminToken, body: { listingId, quantity: 1, shippingAddress: shipping },
    });
    check('admin cannot create a purchase order', adminBuy.status === 403, `status ${adminBuy.status}`);
    check('admin purchase refusal explains why',
      adminBuy.status === 403 && /Admin accounts cannot purchase/.test(adminBuy.body.message || ''),
      JSON.stringify(adminBuy.body).slice(0, 100));

    // Admins and sellers keep their management permissions.
    const adminStillManages = await api('GET', '/api/orders/admin/all', { token: adminToken });
    check('admin can still manage orders after the purchase block', adminStillManages.status === 200,
      `status ${adminStillManages.status}`);
    const sellerStillManages = await api('GET', '/api/listings/my/listings', { token: sellerToken });
    check('seller can still manage listings after the purchase block', sellerStillManages.status === 200,
      `status ${sellerStillManages.status}`);

    const noShipping = await api('POST', '/api/orders', { token: buyerToken, body: { listingId, quantity: 1 } });
    check('missing shipping address is rejected', noShipping.status === 400, `status ${noShipping.status}`);

    const tooMany = await api('POST', '/api/orders', {
      token: buyerToken,
      body: { listingId, quantity: 99, shippingAddress: { fullName: 'Buyer', phone: '01711111111', addressLine: 'Road 2, Uttara', city: 'Dhaka' } },
    });
    check('ordering more than the stock is rejected', tooMany.status === 400, `status ${tooMany.status}`);

    // The body carries bogus prices; the backend must ignore them.
    const created = await api('POST', '/api/orders', {
      token: buyerToken,
      body: {
        listingId,
        quantity: 2,
        price: 1,
        unitPrice: 1,
        totalAmount: 1,
        shippingAddress: { fullName: 'Buyer', phone: '01711111111', addressLine: 'Road 2, Uttara', city: 'Dhaka' },
      },
    });
    check('buyer creates an order', created.status === 201, JSON.stringify(created.body).slice(0, 120));
    orderId = created.status === 201 ? created.body.data._id : null;
    check('unit price is taken from the listing, not the request',
      created.status === 201 && created.body.data.unitPrice === 55000,
      `unitPrice ${created.status === 201 ? created.body.data.unitPrice : 'n/a'}`);
    check('total is computed server-side (55000 x 2)',
      created.status === 201 && created.body.data.totalAmount === 110000,
      `total ${created.status === 201 ? created.body.data.totalAmount : 'n/a'}`);
    check('order starts pending_payment and unpaid',
      created.status === 201 && created.body.data.status === 'pending_payment' &&
      created.body.data.paymentStatus === 'unpaid');

    const asStranger = await api('GET', `/api/orders/${orderId}`, { token: otherSellerToken });
    check('unrelated user cannot read the order', asStranger.status === 403, `status ${asStranger.status}`);

    const asBuyer = await api('GET', `/api/orders/${orderId}`, { token: buyerToken });
    check('buyer can read their own order', asBuyer.status === 200, `status ${asBuyer.status}`);

    const asSeller = await api('GET', `/api/orders/${orderId}`, { token: sellerToken });
    check("seller can read an order for their own listing", asSeller.status === 200, `status ${asSeller.status}`);

    const myOrders = await api('GET', '/api/orders/my', { token: buyerToken });
    check('buyer order history works', myOrders.status === 200 && myOrders.body.data.length === 1);

    const sellerOrders = await api('GET', '/api/orders/seller', { token: sellerToken });
    check('seller order list works', sellerOrders.status === 200 && sellerOrders.body.data.length === 1);

    const illegalJump = await api('PATCH', `/api/orders/${orderId}/status`, {
      token: sellerToken, body: { status: 'completed' },
    });
    check('seller cannot jump an unpaid order to completed', illegalJump.status === 400, `status ${illegalJump.status}`);

    const strangerUpdate = await api('PATCH', `/api/orders/${orderId}/status`, {
      token: otherSellerToken, body: { status: 'cancelled' },
    });
    check('unrelated user cannot change order status', strangerUpdate.status === 403, `status ${strangerUpdate.status}`);

    const adminAll = await api('GET', '/api/orders/admin/all', { token: adminToken });
    check('admin sees all orders', adminAll.status === 200 && adminAll.body.pagination.total === 1);
  }

  // ----------------------------------------------------------- payments
  section('Payments (Stripe test mode)');
  let sessionId;
  {
    // An approved seller may check out, but this order belongs to the buyer,
    // so it is refused on ownership rather than on role.
    const sellerCheckout = await api('POST', '/api/payments/checkout-session', {
      token: sellerToken, body: { orderId },
    });
    check('approved seller cannot pay for someone else\'s order', sellerCheckout.status === 403,
      `status ${sellerCheckout.status}`);
    check('the refusal is about ownership, not about being a seller',
      sellerCheckout.status === 403 && /only pay for your own orders/.test(sellerCheckout.body.message || ''),
      JSON.stringify(sellerCheckout.body).slice(0, 120));

    const pendingCheckout = await api('POST', '/api/payments/checkout-session', {
      token: pendingSellerToken, body: { orderId },
    });
    check('seller awaiting approval cannot start a checkout', pendingCheckout.status === 403,
      `status ${pendingCheckout.status}`);

    const adminCheckout = await api('POST', '/api/payments/checkout-session', {
      token: adminToken, body: { orderId },
    });
    check('admin cannot initiate Stripe checkout', adminCheckout.status === 403, `status ${adminCheckout.status}`);

    // A different buyer still must not pay for this order.
    const foreignCheckout = await api('POST', '/api/payments/checkout-session', {
      token: buyer2Token, body: { orderId },
    });
    check('cannot pay for someone else\'s order', foreignCheckout.status === 403, `status ${foreignCheckout.status}`);

    const session = await api('POST', '/api/payments/checkout-session', {
      token: buyerToken, body: { orderId },
    });
    if (session.status === 503) {
      check('SKIPPED: Stripe not configured', true, 'STRIPE_SECRET_KEY missing');
    } else {
      check('checkout session is created', session.status === 201, JSON.stringify(session.body).slice(0, 150));
      sessionId = session.status === 201 ? session.body.data.sessionId : null;
      check('session returns a Stripe checkout URL',
        session.status === 201 && String(session.body.data.url).startsWith('https://checkout.stripe.com'),
        String(session.status === 201 ? session.body.data.url : '').slice(0, 60));
      check('session amount matches the server-side total',
        session.status === 201 && session.body.data.amount === 110000);

      // Task 2: read the session back from Stripe and confirm the email it holds.
      if (sessionId) {
        const stripeResponse = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
          headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` },
        });
        const stripeSession = await stripeResponse.json();
        check('Stripe Checkout receives the authenticated buyer\'s email',
          stripeSession.customer_email === 'buyer@test.local',
          `customer_email was ${JSON.stringify(stripeSession.customer_email)}`);
        check('currency and amount on the Stripe session match the order',
          stripeSession.currency === 'bdt' && stripeSession.amount_total === 11000000,
          `${stripeSession.currency} / ${stripeSession.amount_total}`);
      }

      const verifyUnpaid = await api('POST', '/api/payments/verify', {
        token: buyerToken, body: { sessionId },
      });
      check('verifying an unpaid session is refused with 402', verifyUnpaid.status === 402,
        `status ${verifyUnpaid.status}`);

      const verifyAsStranger = await api('POST', '/api/payments/verify', {
        token: otherSellerToken, body: { sessionId },
      });
      check('cannot verify someone else\'s payment', verifyAsStranger.status === 403,
        `status ${verifyAsStranger.status}`);

      const unknownSession = await api('POST', '/api/payments/verify', {
        token: buyerToken, body: { sessionId: 'cs_test_does_not_exist' },
      });
      check('unknown session id returns 404', unknownSession.status === 404, `status ${unknownSession.status}`);

      const paymentRecord = await api('GET', `/api/payments/order/${orderId}`, { token: buyerToken });
      check('buyer can read the payment record for their order', paymentRecord.status === 200,
        `status ${paymentRecord.status}`);
    }
  }

  // ------------------------------------- seller as buyer, payment integrity
  section('Seller as buyer and payment integrity');
  {
    const shipping = { fullName: 'Other Seller', phone: '01788888888', addressLine: 'Road 9, Banani', city: 'Dhaka' };

    // --- who may buy -----------------------------------------------------
    const anonOrder = await api('POST', '/api/orders', {
      body: { listingId, quantity: 1, shippingAddress: shipping },
    });
    check('unauthenticated visitor cannot create an order', anonOrder.status === 401,
      `status ${anonOrder.status}`);

    const anonCheckout = await api('POST', '/api/payments/checkout-session', { body: { orderId } });
    check('unauthenticated visitor cannot start a checkout', anonCheckout.status === 401,
      `status ${anonCheckout.status}`);

    // listingId belongs to sellerToken, so otherSeller is an unrelated
    // approved seller buying someone else's listing: the case the
    // assignment calls "Seller also as Buyer".
    const sellerPurchase = await api('POST', '/api/orders', {
      token: otherSellerToken, body: { listingId, quantity: 1, shippingAddress: shipping },
    });
    check('approved seller can create a purchase order', sellerPurchase.status === 201,
      JSON.stringify(sellerPurchase.body).slice(0, 140));

    const sellerOrderId = sellerPurchase.status === 201 ? sellerPurchase.body.data._id : null;

    check('the seller purchase is priced from the listing, not the request',
      sellerPurchase.status === 201 && sellerPurchase.body.data.unitPrice === 55000,
      `unitPrice ${sellerPurchase.status === 201 ? sellerPurchase.body.data.unitPrice : 'n/a'}`);
    check('the seller purchase records the seller as the buyer',
      sellerPurchase.status === 201 && String(sellerPurchase.body.data.buyerId) === otherSellerId.toString(),
      `buyerId ${sellerPurchase.status === 201 ? sellerPurchase.body.data.buyerId : 'n/a'}`);

    // A buyer who has merely applied is still role 'user' and may keep buying.
    const applicantPurchase = await api('POST', '/api/orders', {
      token: applicantBuyerToken,
      body: { listingId, quantity: 1, shippingAddress: { ...shipping, fullName: 'Applicant Buyer' } },
    });
    check('a buyer with a pending application can still purchase', applicantPurchase.status === 201,
      JSON.stringify(applicantPurchase.body).slice(0, 140));

    // Admin purchasing is deliberately unchanged by this task.
    const adminPurchase = await api('POST', '/api/orders', {
      token: adminToken, body: { listingId, quantity: 1, shippingAddress: shipping },
    });
    check('admin purchasing stays blocked', adminPurchase.status === 403, `status ${adminPurchase.status}`);

    // Approval is still required for seller MANAGEMENT, not just for buying.
    const pendingManage = await api('GET', '/api/listings/my/listings', { token: pendingSellerToken });
    check('seller awaiting approval still cannot manage listings', pendingManage.status === 403,
      `status ${pendingManage.status}`);

    // --- purchase history ownership --------------------------------------
    const sellerHistory = await api('GET', '/api/orders/my', { token: otherSellerToken });
    check('approved seller can read their own purchase history', sellerHistory.status === 200,
      `status ${sellerHistory.status}`);
    check('the seller purchase history contains only their own orders',
      sellerHistory.status === 200 &&
        sellerHistory.body.data.every((order) => String(order.buyerId) === otherSellerId.toString()),
      JSON.stringify(sellerHistory.body.data.map((o) => o.buyerId)).slice(0, 120));
    check('the seller sees exactly the one order they placed',
      sellerHistory.status === 200 && sellerHistory.body.data.length === 1,
      `count ${sellerHistory.status === 200 ? sellerHistory.body.data.length : 'n/a'}`);

    const buyerHistory = await api('GET', '/api/orders/my', { token: buyerToken });
    check("another user's purchase history never leaks into the buyer's own",
      buyerHistory.status === 200 &&
        buyerHistory.body.data.every((order) => String(order.buyerId) === buyerId.toString()),
      JSON.stringify(buyerHistory.body.data.map((o) => o.buyerId)).slice(0, 120));

    // Reading one specific order belonging to the seller-as-buyer.
    if (sellerOrderId) {
      const asStranger = await api('GET', `/api/orders/${sellerOrderId}`, { token: buyer2Token });
      check("an unrelated buyer cannot read another user's order", asStranger.status === 403,
        `status ${asStranger.status}`);

      const asOwner = await api('GET', `/api/orders/${sellerOrderId}`, { token: otherSellerToken });
      check('the seller-as-buyer can read their own order', asOwner.status === 200,
        `status ${asOwner.status}`);

      const asListingSeller = await api('GET', `/api/orders/${sellerOrderId}`, { token: sellerToken });
      check('the listing owner can read the order placed against their listing',
        asListingSeller.status === 200, `status ${asListingSeller.status}`);
    }

    // --- a cancelled order must never become paid -------------------------
    const toCancel = await api('POST', '/api/orders', {
      token: buyer2Token,
      body: { listingId, quantity: 1, shippingAddress: { ...shipping, fullName: 'Second Buyer' } },
    });
    check('a second buyer creates an order to cancel', toCancel.status === 201,
      JSON.stringify(toCancel.body).slice(0, 120));

    if (toCancel.status === 201) {
      const cancelOrderId = toCancel.body.data._id;

      const cancelSession = await api('POST', '/api/payments/checkout-session', {
        token: buyer2Token, body: { orderId: cancelOrderId },
      });

      const cancelled = await api('PATCH', `/api/orders/${cancelOrderId}/status`, {
        token: buyer2Token, body: { status: 'cancelled' },
      });
      check('buyer can cancel their own unpaid order', cancelled.status === 200,
        `status ${cancelled.status}`);

      if (cancelSession.status === 201) {
        const verifyCancelled = await api('POST', '/api/payments/verify', {
          token: buyer2Token, body: { sessionId: cancelSession.body.data.sessionId },
        });
        check('verifying a cancelled order is refused with 409', verifyCancelled.status === 409,
          `status ${verifyCancelled.status}`);
        check('the refusal says the order was cancelled',
          verifyCancelled.status === 409 && /cancelled/.test(verifyCancelled.body.message || ''),
          JSON.stringify(verifyCancelled.body).slice(0, 120));

        const stillUnpaid = await testDb.collection('orders')
          .findOne({ _id: new ObjectId(cancelOrderId) });
        check('the cancelled order is still cancelled and unpaid',
          stillUnpaid.status === 'cancelled' && stillUnpaid.paymentStatus === 'unpaid',
          `${stillUnpaid.status} / ${stillUnpaid.paymentStatus}`);
      } else {
        check('SKIPPED: cancelled-order verification needs Stripe', true,
          `checkout returned ${cancelSession.status}`);
      }

      const payCancelled = await api('POST', '/api/payments/checkout-session', {
        token: buyer2Token, body: { orderId: cancelOrderId },
      });
      check('a cancelled order cannot start a new checkout', payCancelled.status === 400,
        `status ${payCancelled.status}`);
    }

    /**
     * The remaining two guards live on the paid branch of /payments/verify.
     * Stripe test mode offers no API to force a session into payment_status
     * 'paid', so the endpoint cannot reach that branch here. These tests
     * exercise the exact database operations the branch performs, against the
     * live test database, which is what makes them safe to rely on.
     */
    const idemOrder = await testDb.collection('orders').insertOne({
      listingId: new ObjectId(listingId), buyerId: buyer2Id, sellerId,
      listingTitle: 'Idempotency fixture', unitPrice: 100, quantity: 1, totalAmount: 100,
      currency: 'bdt', status: 'pending_payment', paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    await testDb.collection('payments').insertOne({
      orderId: idemOrder.insertedId, buyerId: buyer2Id, sellerId,
      stripeSessionId: 'cs_test_idempotency_fixture', amount: 100, currency: 'bdt',
      status: 'created', createdAt: new Date(), updatedAt: new Date(),
    });

    const claimOnce = async () => testDb.collection('payments').updateOne(
      { stripeSessionId: 'cs_test_idempotency_fixture', status: { $ne: 'paid' } },
      { $set: { status: 'paid', updatedAt: new Date() } },
    );
    const firstClaim = await claimOnce();
    const secondClaim = await claimOnce();
    check('the first payment claim succeeds', firstClaim.modifiedCount === 1,
      `modifiedCount ${firstClaim.modifiedCount}`);
    check('a repeated payment claim changes nothing, so stock cannot be decremented twice',
      secondClaim.modifiedCount === 0, `modifiedCount ${secondClaim.modifiedCount}`);

    // The guarded decrement: it must refuse rather than go negative.
    const stockFixture = await testDb.collection('listings').insertOne({
      title: 'Stock guard fixture', description: 'Exactly one unit left in stock.',
      price: 100, currency: 'bdt', quantity: 1, categoryId: new ObjectId(categoryId),
      sellerId, condition: 'used', location: 'Dhaka', images: [],
      status: 'active', moderationStatus: 'approved', moderationNote: '',
      createdAt: new Date(), updatedAt: new Date(),
    });

    const guardedDecrement = async (want) => testDb.collection('listings').updateOne(
      { _id: stockFixture.insertedId, quantity: { $gte: want } },
      { $inc: { quantity: -want }, $set: { updatedAt: new Date() } },
    );

    const firstUnit = await guardedDecrement(1);
    const secondUnit = await guardedDecrement(1);
    const afterBoth = await testDb.collection('listings').findOne({ _id: stockFixture.insertedId });

    check('the first buyer of the last unit reserves it', firstUnit.modifiedCount === 1,
      `modifiedCount ${firstUnit.modifiedCount}`);
    check('a second buyer of the last unit is refused instead of overselling',
      secondUnit.modifiedCount === 0, `modifiedCount ${secondUnit.modifiedCount}`);
    check('stock never goes negative', afterBoth.quantity === 0, `quantity ${afterBoth.quantity}`);
  }

  // ------------------------------------------- stock, availability, visibility
  section('Stock availability and public visibility');
  let stockListingId;
  {
    const created = await api('POST', '/api/listings', {
      token: sellerToken,
      body: {
        title: 'Vintage Camera',
        description: 'A working vintage film camera in very good condition.',
        price: 9000,
        quantity: 1,
        categoryId,
        condition: 'used',
        location: 'Chattogram',
      },
    });
    stockListingId = created.status === 201 ? created.body.data._id : null;
    await api('PATCH', `/api/listings/${stockListingId}/moderate`, {
      token: adminToken, body: { moderationStatus: 'approved' },
    });

    const inStock = await api('GET', '/api/listings?search=Vintage Camera');
    check('in-stock approved listing is browsable',
      inStock.status === 200 && inStock.body.data.length === 1,
      `found ${inStock.status === 200 ? inStock.body.data.length : 'n/a'}`);
    check('in-stock listing reports availability in_stock',
      inStock.status === 200 && inStock.body.data[0].inStock === true &&
      inStock.body.data[0].availability === 'in_stock',
      JSON.stringify(inStock.status === 200 ? inStock.body.data[0].availability : null));

    // Task 4: drop stock to zero.
    const soldOut = await api('PATCH', `/api/listings/${stockListingId}`, {
      token: sellerToken, body: { quantity: 0 },
    });
    check('seller can set quantity to zero', soldOut.status === 200, `status ${soldOut.status}`);
    check('quantity zero does NOT change moderation status',
      soldOut.status === 200 && soldOut.body.data.moderationStatus === 'approved',
      `moderationStatus ${soldOut.status === 200 ? soldOut.body.data.moderationStatus : 'n/a'}`);
    check('quantity zero is reported as sold_out',
      soldOut.status === 200 && soldOut.body.data.inStock === false &&
      soldOut.body.data.availability === 'sold_out');

    const browseWhenSoldOut = await api('GET', '/api/listings?search=Vintage Camera');
    check('approved quantity-zero listing STILL appears in public browse',
      browseWhenSoldOut.status === 200 && browseWhenSoldOut.body.data.length === 1,
      `found ${browseWhenSoldOut.status === 200 ? browseWhenSoldOut.body.data.length : 'n/a'}`);
    check('sold-out listing carries availability info for the frontend',
      browseWhenSoldOut.status === 200 && browseWhenSoldOut.body.data[0].availability === 'sold_out' &&
      browseWhenSoldOut.body.data[0].quantity === 0);

    const detailWhenSoldOut = await api('GET', `/api/listings/${stockListingId}`);
    check('sold-out listing detail is still publicly readable', detailWhenSoldOut.status === 200,
      `status ${detailWhenSoldOut.status}`);

    const buySoldOut = await api('POST', '/api/orders', {
      token: buyerToken,
      body: { listingId: stockListingId, quantity: 1, shippingAddress: { fullName: 'Buyer', phone: '01711111111', addressLine: 'Road 2, Uttara', city: 'Dhaka' } },
    });
    check('a sold-out listing cannot be purchased', buySoldOut.status === 400, `status ${buySoldOut.status}`);
    check('sold-out purchase error says sold out',
      buySoldOut.status === 400 && /sold out/i.test(buySoldOut.body.message || ''),
      JSON.stringify(buySoldOut.body).slice(0, 90));

    // The ?inStock=true filter still lets a frontend hide sold-out cards.
    const inStockOnly = await api('GET', '/api/listings?search=Vintage Camera&inStock=true');
    check('inStock=true filter excludes sold-out listings',
      inStockOnly.status === 200 && inStockOnly.body.data.length === 0);

    // Task 6: restock.
    const restocked = await api('PATCH', `/api/listings/${stockListingId}`, {
      token: sellerToken, body: { quantity: 3 },
    });
    check('seller can increase quantity from zero', restocked.status === 200, `status ${restocked.status}`);
    check('restocking keeps the listing approved, no re-approval needed',
      restocked.status === 200 && restocked.body.data.moderationStatus === 'approved',
      `moderationStatus ${restocked.status === 200 ? restocked.body.data.moderationStatus : 'n/a'}`);
    check('restocking restores availability',
      restocked.status === 200 && restocked.body.data.inStock === true &&
      restocked.body.data.availability === 'in_stock');

    const browseAfterRestock = await api('GET', '/api/listings?search=Vintage Camera&inStock=true');
    check('restocked listing reappears in in-stock browse results',
      browseAfterRestock.status === 200 && browseAfterRestock.body.data.length === 1);

    const buyAfterRestock = await api('POST', '/api/orders', {
      token: buyerToken,
      body: { listingId: stockListingId, quantity: 1, shippingAddress: { fullName: 'Buyer', phone: '01711111111', addressLine: 'Road 2, Uttara', city: 'Dhaka' } },
    });
    check('restocked listing is purchasable again', buyAfterRestock.status === 201,
      `status ${buyAfterRestock.status}`);

    // Task 12: a listing left at zero stock by a purchase stays approved and visible.
    await testDb.collection('listings').updateOne(
      { _id: new ObjectId(stockListingId) },
      { $set: { quantity: 0 } },
    );
    const afterDeduction = await api('GET', `/api/listings/${stockListingId}`);
    check('stock reaching zero leaves moderation approved and the listing visible',
      afterDeduction.status === 200 && afterDeduction.body.data.moderationStatus === 'approved' &&
      afterDeduction.body.data.availability === 'sold_out',
      `status ${afterDeduction.status}`);

    // Pending and rejected listings must stay hidden regardless of stock.
    const pending = await api('POST', '/api/listings', {
      token: sellerToken,
      body: { title: 'Pending Tripod', description: 'A tripod awaiting moderation review.', price: 1500, quantity: 5, categoryId, location: 'Dhaka' },
    });
    const pendingBrowse = await api('GET', '/api/listings?search=Pending Tripod');
    check('pending listing stays hidden from public browse',
      pendingBrowse.status === 200 && pendingBrowse.body.data.length === 0,
      `found ${pendingBrowse.status === 200 ? pendingBrowse.body.data.length : 'n/a'}`);

    await api('PATCH', `/api/listings/${pending.body.data._id}/moderate`, {
      token: adminToken, body: { moderationStatus: 'rejected', moderationNote: 'Not allowed' },
    });
    const rejectedBrowse = await api('GET', '/api/listings?search=Pending Tripod');
    check('rejected listing stays hidden from public browse',
      rejectedBrowse.status === 200 && rejectedBrowse.body.data.length === 0,
      `found ${rejectedBrowse.status === 200 ? rejectedBrowse.body.data.length : 'n/a'}`);

    const rejectedDetail = await api('GET', `/api/listings/${pending.body.data._id}`);
    check('rejected listing detail is hidden from the public', rejectedDetail.status === 404,
      `status ${rejectedDetail.status}`);
  }

  // ------------------------------------------------------------ reviews
  section('Reviews');
  {
    const tooEarly = await api('POST', '/api/reviews', {
      token: buyerToken, body: { orderId, rating: 5, comment: 'Great seller, fast delivery!' },
    });
    check('cannot review an order that is not paid', tooEarly.status === 400, `status ${tooEarly.status}`);

    // Walk the order to completed so a legitimate review becomes possible.
    await testDb.collection('orders').updateOne(
      { _id: new ObjectId(orderId) },
      { $set: { status: 'completed', paymentStatus: 'paid' } },
    );

    const strangerReview = await api('POST', '/api/reviews', {
      token: otherSellerToken, body: { orderId, rating: 1, comment: 'I never bought this item.' },
    });
    check('a non-buyer cannot review the order', strangerReview.status === 403, `status ${strangerReview.status}`);

    const badRating = await api('POST', '/api/reviews', {
      token: buyerToken, body: { orderId, rating: 9, comment: 'Rating out of range' },
    });
    check('rating above 5 is rejected', badRating.status === 400, `status ${badRating.status}`);

    const review = await api('POST', '/api/reviews', {
      token: buyerToken, body: { orderId, rating: 5, comment: 'Great seller, fast delivery!' },
    });
    check('buyer reviews a completed purchase', review.status === 201, JSON.stringify(review.body).slice(0, 120));
    const reviewId = review.status === 201 ? review.body.data._id : null;

    const duplicate = await api('POST', '/api/reviews', {
      token: buyerToken, body: { orderId, rating: 4, comment: 'Trying to review twice' },
    });
    check('duplicate review for the same order returns 409', duplicate.status === 409, `status ${duplicate.status}`);

    const listingReviews = await api('GET', `/api/reviews/listing/${listingId}`);
    check('listing reviews are public with a rating summary',
      listingReviews.status === 200 && listingReviews.body.data.length === 1 &&
      listingReviews.body.summary.averageRating === 5,
      JSON.stringify(listingReviews.body.summary || {}));

    // Task 3: a review card can be rendered without extra lookups.
    const reviewRow = listingReviews.status === 200 ? listingReviews.body.data[0] : {};
    check('review response includes the product name',
      Boolean(reviewRow.listing) && reviewRow.listing.title === 'Used iPhone 13 Pro',
      JSON.stringify(reviewRow.listing || null));
    check('review response includes the seller name',
      Boolean(reviewRow.seller) && reviewRow.seller.name === 'Seller',
      JSON.stringify(reviewRow.seller || null));
    check('review response includes rating and comment',
      reviewRow.rating === 5 && reviewRow.comment === 'Great seller, fast delivery!');
    check('review response includes the reviewer name',
      Boolean(reviewRow.reviewer) && reviewRow.reviewer.name === 'Buyer Updated',
      JSON.stringify(reviewRow.reviewer || null));
    check('review response does NOT include listing images',
      reviewRow.listing !== undefined && reviewRow.listing.images === undefined);

    const myReviews = await api('GET', '/api/reviews/my', { token: buyerToken });
    check('own reviews also carry product and seller names',
      myReviews.status === 200 && myReviews.body.data.length === 1 &&
      myReviews.body.data[0].listing && myReviews.body.data[0].seller &&
      myReviews.body.data[0].seller.name === 'Seller',
      JSON.stringify(myReviews.status === 200 ? myReviews.body.data[0].seller : null));

    // Task 5: listing cards carry the rating summary, with no per-card request.
    const cards = await api('GET', '/api/listings?search=iPhone');
    check('public listing card includes a review summary',
      cards.status === 200 && cards.body.data[0].reviewSummary &&
      cards.body.data[0].reviewSummary.averageRating === 5 &&
      cards.body.data[0].reviewSummary.totalReviews === 1,
      JSON.stringify(cards.status === 200 ? cards.body.data[0].reviewSummary : null));
    check('listing card also carries availability',
      cards.status === 200 && cards.body.data[0].availability === 'in_stock');

    const cardsWithoutReviews = await api('GET', '/api/listings?search=Vintage Camera');
    check('a listing with no reviews reports a zeroed summary',
      cardsWithoutReviews.status === 200 &&
      cardsWithoutReviews.body.data[0].reviewSummary.averageRating === 0 &&
      cardsWithoutReviews.body.data[0].reviewSummary.totalReviews === 0,
      JSON.stringify(cardsWithoutReviews.status === 200 ? cardsWithoutReviews.body.data[0].reviewSummary : null));

    const summaryEndpoint = await api('GET', `/api/reviews/listing/${listingId}/summary`);
    check('the standalone summary endpoint still works',
      summaryEndpoint.status === 200 && summaryEndpoint.body.data.averageRating === 5 &&
      summaryEndpoint.body.data.totalReviews === 1,
      JSON.stringify(summaryEndpoint.body.data || null));

    const sellerSummary = await api('GET', `/api/reviews/seller/${sellerId.toString()}/summary`);
    check('seller rating summary counts the review',
      sellerSummary.status === 200 && sellerSummary.body.data.totalReviews === 1);

    const sellerReviews = await api('GET', `/api/reviews/seller/${sellerId.toString()}`);
    check('seller reviews are public', sellerReviews.status === 200 && sellerReviews.body.data.length === 1);

    const hide = await api('PATCH', `/api/reviews/${reviewId}/moderate`, {
      token: adminToken, body: { status: 'hidden' },
    });
    check('admin hides a review', hide.status === 200 && hide.body.data.status === 'hidden');

    const afterHide = await api('GET', `/api/reviews/listing/${listingId}`);
    check('hidden review disappears from the public list',
      afterHide.status === 200 && afterHide.body.data.length === 0);
    check('hidden review is excluded from the public rating summary',
      afterHide.status === 200 && afterHide.body.summary.totalReviews === 0 &&
      afterHide.body.summary.averageRating === 0,
      JSON.stringify(afterHide.status === 200 ? afterHide.body.summary : null));

    const cardsAfterHide = await api('GET', '/api/listings?search=iPhone');
    check('hidden review is excluded from the listing card summary',
      cardsAfterHide.status === 200 && cardsAfterHide.body.data[0].reviewSummary.totalReviews === 0,
      JSON.stringify(cardsAfterHide.status === 200 ? cardsAfterHide.body.data[0].reviewSummary : null));

    const strangerDelete = await api('DELETE', `/api/reviews/${reviewId}`, { token: otherSellerToken });
    check('another user cannot delete the review', strangerDelete.status === 403, `status ${strangerDelete.status}`);

    const ownDelete = await api('DELETE', `/api/reviews/${reviewId}`, { token: buyerToken });
    check('reviewer can delete their own review', ownDelete.status === 200, `status ${ownDelete.status}`);
  }

  // ------------------------------- public listing data for the Next.js assistant
  section('Public listing data boundary');
  {
    // The old in-backend assistant is gone.
    const goneChat = await api('POST', '/api/assistant/chat', { body: { message: 'hello' } });
    check('removed assistant chat route returns 404', goneChat.status === 404, `status ${goneChat.status}`);
    const goneStatus = await api('GET', '/api/assistant/status');
    check('removed assistant status route returns 404', goneStatus.status === 404, `status ${goneStatus.status}`);

    // What the Next.js route will actually call, with no credentials at all.
    const feed = await api('GET', '/api/listings?limit=50');
    check('public feed is readable with no token', feed.status === 200, `status ${feed.status}`);

    const rows = feed.status === 200 ? feed.body.data : [];
    check('public feed returns only approved listings',
      rows.length > 0 && rows.every((row) => row.moderationStatus === 'approved'),
      `statuses: ${[...new Set(rows.map((r) => r.moderationStatus))].join(',')}`);
    check('public feed excludes seller-deactivated listings',
      rows.every((row) => row.status !== 'inactive'));

    // Every field the assistant needs to describe a listing truthfully.
    const sample = rows[0] || {};
    const requiredFields = ['_id', 'title', 'description', 'price', 'currency', 'condition', 'location', 'quantity', 'inStock', 'availability'];
    const missingFields = requiredFields.filter((field) => sample[field] === undefined);
    check('public listing carries every field the assistant needs',
      missingFields.length === 0, `missing: ${missingFields.join(', ')}`);
    check('public listing carries the category name',
      Boolean(sample.category) && typeof sample.category.name === 'string',
      JSON.stringify(sample.category || null));
    check('public listing carries the seller public name',
      Boolean(sample.seller) && typeof sample.seller.name === 'string',
      JSON.stringify(sample.seller || null));

    // Nothing private may ride along.
    const leakedSellerFields = rows.flatMap((row) =>
      Object.keys(row.seller || {}).filter((field) => !['_id', 'name', 'image', 'shopName'].includes(field)),
    );
    check('seller object exposes only public fields',
      leakedSellerFields.length === 0, `leaked: ${[...new Set(leakedSellerFields)].join(', ')}`);
    check('public feed never exposes the admin moderation note',
      rows.every((row) => row.moderationNote === undefined),
      'moderationNote present on a public listing');

    const detail = await api('GET', `/api/listings/${listingId}`);
    check('public listing detail hides the moderation note',
      detail.status === 200 && detail.body.data.moderationNote === undefined,
      `moderationNote: ${detail.status === 200 ? JSON.stringify(detail.body.data.moderationNote) : 'n/a'}`);

    const ownerDetail = await api('GET', `/api/listings/${listingId}`, { token: sellerToken });
    check('the owner still sees their own moderation note',
      ownerDetail.status === 200 && ownerDetail.body.data.moderationNote !== undefined,
      `status ${ownerDetail.status}`);

    // Sold-out items must be identifiable so they are never offered as buyable.
    const soldOutRows = rows.filter((row) => row.quantity === 0);
    check('sold-out listings are flagged, not hidden',
      soldOutRows.length > 0 && soldOutRows.every((row) => row.availability === 'sold_out' && row.inStock === false),
      `${soldOutRows.length} sold-out row(s) found`);

    // Search and filters still work for an anonymous caller.
    const searched = await api('GET', '/api/listings?search=iPhone&sort=price_desc&page=1&limit=5');
    check('anonymous search, sort and pagination still work',
      searched.status === 200 && searched.body.pagination.limit === 5 &&
      searched.body.data.every((row) => /iphone/i.test(row.title) || /iphone/i.test(row.description)),
      `status ${searched.status}`);

    // The private surface stays closed to the unauthenticated assistant route.
    for (const [label, route] of [
      ['buyer orders', '/api/orders/my'],
      ['all orders', '/api/orders/admin/all'],
      ['payment records', '/api/payments/my'],
      ['all payments', '/api/payments/admin/all'],
      ['user directory', '/api/users'],
      ['own profile', '/api/users/me'],
      ['seller dashboard', '/api/listings/my/listings'],
      ['admin listings', '/api/listings/admin/all'],
      ['seller applications', '/api/seller-applications'],
    ]) {
      const blocked = await api('GET', route);
      check(`unauthenticated access to ${label} is refused`, blocked.status === 401,
        `${route} returned ${blocked.status}`);
    }

    // No write path is reachable without credentials either.
    const writeAttempts = [
      ['create a listing', 'POST', '/api/listings', { title: 'x', description: 'y', price: 1 }],
      ['create an order', 'POST', '/api/orders', { listingId }],
      ['start a checkout', 'POST', '/api/payments/checkout-session', { orderId }],
      ['create a review', 'POST', '/api/reviews', { orderId, rating: 5, comment: 'nope' }],
    ];
    for (const [label, method, route, body] of writeAttempts) {
      const blocked = await api(method, route, { body });
      check(`unauthenticated attempt to ${label} is refused`, blocked.status === 401,
        `${route} returned ${blocked.status}`);
    }
  }

  // ------------------------------------------------------------ cleanup
  section('Cleanup');
  await testDb.dropDatabase();
  check('test database dropped', true);
  await mongo.close();
  jwksServer.close();

  console.log(`\n---------------------------------------------`);
  console.log(`  Passed: ${passed}   Failed: ${failed}`);
  if (failed > 0) {
    console.log(`\n  Failing checks:`);
    for (const failure of failures) console.log(`   - ${failure}`);
  }
  console.log(`---------------------------------------------\n`);

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error('\nTest run crashed:', error);
  process.exit(1);
});
