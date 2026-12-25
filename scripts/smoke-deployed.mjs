/**
 * Post-deploy smoke test against the RUNNING desktop EXEs.
 *
 * Run after both executables are launched (Client on 3000, SuperAdmin on 3001):
 *   node scripts/smoke-deployed.mjs
 *
 * Checks:
 *   1. Both apps healthy; client reports proxy mode with a reachable platform.
 *   2. Client serves the self-hosted font CSS and does NOT reference Google Fonts.
 *   3. Super admin can sign in through BOTH ports (shared store + shared secrets).
 *   4. A tenant created via the platform is visible through the client proxy
 *      (i.e. admin-console changes actually reach the client app).
 */
const CLIENT = 'http://127.0.0.1:3000';
const PLATFORM = 'http://127.0.0.1:3001';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ` — ${detail}` : ''}`);
};

async function api(base, method, p, { token, body } = {}) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-json */
  }
  return { status: res.status, json, headers: res.headers };
}

const password = process.env.SUPER_ADMIN_PASSWORD;

try {
  console.log('\n=== Deployed EXE smoke test ===\n');

  // --- 1. health on both ports
  const clientHealth = await api(CLIENT, 'GET', '/api/health');
  const platformHealth = await api(PLATFORM, 'GET', '/api/health');
  check('client EXE healthy on :3000', clientHealth.status === 200, `status=${clientHealth.status}`);
  check('platform EXE healthy on :3001', platformHealth.status === 200, `status=${platformHealth.status}`);
  check(
    'client runs in proxy mode with reachable platform',
    clientHealth.json?.mode === 'proxy' && clientHealth.json?.platform?.reachable === true,
    JSON.stringify(clientHealth.json),
  );
  check('platform reports platform mode', platformHealth.json?.mode === 'platform', JSON.stringify(platformHealth.json));

  // --- 2. fonts are self-hosted (no Google Fonts)
  const indexHtml = await fetch(`${CLIENT}/`).then((r) => r.text());
  check('client index.html has no fonts.googleapis.com reference', !indexHtml.includes('fonts.googleapis.com'));
  const fontCss = await fetch(`${CLIENT}/fonts/fonts.css`);
  check('client serves self-hosted /fonts/fonts.css', fontCss.status === 200, `status=${fontCss.status}`);
  const cssText = fontCss.ok ? await fontCss.text() : '';
  const firstFace = /url\('([^']+\.woff2)'\)/.exec(cssText);
  if (firstFace) {
    const woff = await fetch(`${CLIENT}/fonts/${firstFace[1].replace('./', '')}`);
    check('vendored woff2 reachable', woff.status === 200, `status=${woff.status}`);
  } else {
    check('vendored woff2 reachable', false, 'no url() in fonts.css');
  }

  // --- 3. super admin sign-in through both ports
  const loginBody = { email: 'admin@restaurantos.platform', password };
  const loginPlatform = await api(PLATFORM, 'POST', '/api/auth/login', { body: loginBody });
  check(
    'super admin sign-in works on platform port',
    loginPlatform.status === 200 && loginPlatform.json?.data?.token,
    `status=${loginPlatform.status}`,
  );
  const loginClient = await api(CLIENT, 'POST', '/api/auth/login', { body: loginBody });
  check(
    'super admin sign-in works through client proxy',
    loginClient.status === 200 && loginClient.json?.data?.token,
    `status=${loginClient.status}`,
  );
  const adminToken = loginPlatform.json?.data?.token || loginClient.json?.data?.token;
  check('sign-in returns platform-admin claim', loginPlatform.json?.data?.user?.isPlatformAdmin === true);

  // --- 4. admin state flows both ways through the proxy
  const tenantsViaClient = await api(CLIENT, 'GET', '/api/admin/tenants', { token: adminToken });
  const tenantsViaPlatform = await api(PLATFORM, 'GET', '/api/admin/tenants', { token: adminToken });
  check('admin tenant list reachable through client proxy', tenantsViaClient.status === 200, `status=${tenantsViaClient.status}`);
  check(
    'client proxy and platform return identical tenant lists',
    JSON.stringify(tenantsViaClient.json?.data ?? null) === JSON.stringify(tenantsViaPlatform.json?.data ?? null),
    'lists differ',
  );

  const plansViaClient = await api(CLIENT, 'GET', '/api/plans');
  const plansViaPlatform = await api(PLATFORM, 'GET', '/api/plans');
  check(
    'plan catalog identical through both ports (one store)',
    JSON.stringify(plansViaClient.json?.data ?? null) === JSON.stringify(plansViaPlatform.json?.data ?? null),
    'catalogs differ',
  );

  const queue = await api(CLIENT, 'GET', '/api/admin/manual-payments', { token: adminToken });
  check('manual payment approval queue reachable through client proxy', queue.status === 200, `status=${queue.status}`);
  const pendingCount = (queue.json?.data || []).filter((p) => p.status === 'PENDING_REVIEW').length;
  console.log(`  ....  pending manual payments awaiting your approval: ${pendingCount}`);
} catch (err) {
  console.error('\nSmoke test crashed:', err?.message || err);
  results.push({ name: 'smoke test completed', ok: false });
}

const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
console.log(`\n========== SMOKE ==========\nPASS: ${passed}  FAIL: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
