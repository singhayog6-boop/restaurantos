/**
 * Phase 3 — HTTP integration: register → plans → checkout → sandbox pay → provision
 * Requires a running server (dev default: 5173). Override with API_BASE.
 * Run: node src/tests/onboarding-http.mjs
 */
import crypto from 'crypto';

const BASE = process.env.API_BASE || `http://127.0.0.1:${process.env.PORT || 5173}/api`;
const results = [];
function record(name, status, detail = '') {
  results.push({ name, status, detail });
  const icon = status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : '·';
  console.log(`  ${icon} [${status}] ${name}${detail ? ' — ' + detail : ''}`);
}

async function req(path, { method = 'GET', body, token, tenantId } = {}) {
  const headers = { Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, json };
}

async function main() {
  console.log('\n=== Phase 3 HTTP Onboarding Integration ===\n');
  console.log('Target:', BASE);

  // Health
  try {
    const h = await req('/health'.replace('/api','') && '/../health'.length ? '/health' : '/health');
  } catch {}
  let healthOk = false;
  try {
    const res = await fetch(BASE.replace(/\/api$/, '') + '/api/health');
    healthOk = res.ok;
    record('Server health', healthOk ? 'PASS' : 'FAIL', `HTTP ${res.status}`);
  } catch (e) {
    record('Server health', 'NOT RUN', `Cannot connect: ${e.message}`);
    console.log('\nStart the server with: npm run dev\n');
    printSummary();
    process.exitCode = 1;
    return;
  }

  const email = `owner_${crypto.randomBytes(4).toString('hex')}@test.local`;
  const password = 'SecurePass1!';
  const slug = `cafe-${crypto.randomBytes(3).toString('hex')}`;

  // Register
  let token = null;
  {
    const { status, json } = await req('/auth/register', {
      method: 'POST',
      body: { email, fullName: 'Test Owner', password },
    });
    if (status === 201 && json?.data?.token) {
      token = json.data.token;
      record('Register new user', 'PASS', email);
    } else {
      record('Register new user', 'FAIL', `HTTP ${status} ${JSON.stringify(json?.error || json)}`);
    }
  }

  // Login
  {
    const { status, json } = await req('/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if (status === 200 && json?.data?.token) {
      token = json.data.token;
      record('Login', 'PASS');
    } else {
      record('Login', 'FAIL', `HTTP ${status}`);
    }
  }

  // Unauthenticated protected route
  {
    const { status } = await req('/tenant/menu');
    record('Unauthenticated /tenant/menu → 401', status === 401 ? 'PASS' : 'FAIL', `HTTP ${status}`);
  }

  // Plans
  let planId = 'starter';
  {
    const { status, json } = await req('/plans');
    const plans = json?.data || json;
    if (status === 200 && Array.isArray(plans) && plans.length) {
      planId = plans[0].id;
      record('List plans', 'PASS', `${plans.length} plans`);
    } else {
      record('List plans', 'FAIL', `HTTP ${status}`);
    }
  }

  // Checkout
  let orderId = null;
  let providerOrderId = null;
  {
    const { status, json } = await req('/checkout/create-order', {
      method: 'POST',
      token,
      body: {
        planId,
        billingInterval: 'MONTHLY',
        restaurantName: 'Integration Test Cafe',
        restaurantSlug: slug,
        userEmail: email,
        paymentMode: 'GATEWAY',
      },
    });
    if (status === 201 && json?.data?.orderId) {
      orderId = json.data.orderId;
      providerOrderId = json.data.providerOrderId;
      record('Create checkout order', 'PASS', orderId);
      if (json.data.status === 'CREATED') {
        record('Checkout status is CREATED (not PAID)', 'PASS');
      } else {
        record('Checkout status is CREATED (not PAID)', 'FAIL', String(json.data.status));
      }
    } else {
      record('Create checkout order', 'FAIL', `HTTP ${status} ${JSON.stringify(json?.error || {})}`);
    }
  }

  // Invalid payment signature
  {
    const { status, json } = await req('/payments/verify', {
      method: 'POST',
      body: {
        orderId,
        providerPaymentId: 'pay_fake',
        providerSignature: '0'.repeat(64),
        providerOrderId,
      },
    });
    record(
      'Reject invalid payment signature',
      status === 401 || status === 400 ? 'PASS' : 'FAIL',
      `HTTP ${status} ${json?.error?.code || ''}`
    );
  }

  // Sandbox sign + verify
  let jobId = null;
  {
    const payId = `pay_${crypto.randomBytes(6).toString('hex')}`;
    const signRes = await req('/payments/sandbox/sign', {
      method: 'POST',
      body: { orderId, providerPaymentId: payId, providerOrderId },
    });
    if (signRes.status !== 200) {
      record('Sandbox sign', 'FAIL', `HTTP ${signRes.status}`);
    } else {
      record('Sandbox sign', 'PASS');
      const sig = signRes.json?.data?.providerSignature;
      const ver = await req('/payments/verify', {
        method: 'POST',
        body: {
          orderId,
          providerPaymentId: payId,
          providerSignature: sig,
          providerOrderId: signRes.json?.data?.providerOrderId || providerOrderId,
        },
      });
      if (ver.status === 200 && ver.json?.data?.jobId) {
        jobId = ver.json.data.jobId;
        record('Verify valid sandbox payment', 'PASS', `job=${jobId}`);
      } else {
        record('Verify valid sandbox payment', 'FAIL', `HTTP ${ver.status} ${JSON.stringify(ver.json?.error || {})}`);
      }
    }
  }

  // Manual QR subscription payment: submission must remain pending until Super Admin review.
  {
    const manualSlug = `manual-${crypto.randomBytes(3).toString('hex')}`;
    const created = await req('/checkout/create-order', {
      method: 'POST', token,
      body: { planId, billingInterval: 'MONTHLY', restaurantName: 'Manual QR Test Cafe', restaurantSlug: manualSlug, userEmail: email, paymentMode: 'MANUAL_QR' },
    });
    const manualOrderId = created.json?.data?.orderId;
    record('Create manual QR checkout order', created.status === 201 && created.json?.data?.paymentMode === 'MANUAL_QR' ? 'PASS' : 'FAIL', `HTTP ${created.status}`);
    if (manualOrderId) {
      const submitted = await req('/payments/manual-submit', { method: 'POST', token, body: { orderId: manualOrderId, paymentReference: `UTR${crypto.randomBytes(5).toString('hex')}` } });
      record('Manual payment submission remains PENDING_REVIEW', submitted.status === 202 && submitted.json?.data?.status === 'PENDING_REVIEW' && submitted.json?.data?.reviewExpiresAt ? 'PASS' : 'FAIL', `HTTP ${submitted.status}`);
      const bypass = await req('/payments/verify', { method: 'POST', body: { orderId: manualOrderId, providerPaymentId: 'pay_fake_manual', providerSignature: '0'.repeat(64) } });
      record('Gateway verification cannot auto-approve manual QR order', bypass.status === 409 && bypass.json?.error?.code === 'MANUAL_REVIEW_REQUIRED' ? 'PASS' : 'FAIL', `HTTP ${bypass.status}`);
      const status = await req(`/payments/manual-status/${manualOrderId}`, { token });
      record('Owner can refresh manual payment status', status.status === 200 && status.json?.data?.status === 'PENDING_REVIEW' ? 'PASS' : 'FAIL', `HTTP ${status.status}`);
      const duplicate = await req('/payments/manual-submit', { method: 'POST', token, body: { orderId: manualOrderId, paymentReference: 'UTR123456789' } });
      record('Duplicate pending manual submission rejected', duplicate.status === 409 ? 'PASS' : 'FAIL', `HTTP ${duplicate.status}`);
    }
  }

  // Replay verify (idempotent)
  if (orderId && jobId) {
    const payId = `pay_replay_should_not_matter`;
    // Re-verify same order without new sig path — order already PAID
    const signRes = await req('/payments/sandbox/sign', {
      method: 'POST',
      body: { orderId, providerPaymentId: payId, providerOrderId },
    });
    // Even with new sig, already PAID returns existing job
    const ver = await req('/payments/verify', {
      method: 'POST',
      body: {
        orderId,
        providerPaymentId: payId,
        providerSignature: signRes.json?.data?.providerSignature || 'x',
        providerOrderId,
      },
    });
    const idempotent =
      ver.status === 200 &&
      (ver.json?.data?.jobId === jobId || ver.json?.meta?.idempotent || ver.json?.data?.orderStatus === 'PAID');
    record('Idempotent re-verify of PAID order', idempotent ? 'PASS' : 'FAIL', `HTTP ${ver.status}`);
  }

  // Poll provisioning
  if (jobId) {
    let finalStatus = null;
    let tenantId = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const { status, json } = await req(`/provisioning/${jobId}/status`);
      if (status !== 200) {
        record('Provisioning status poll', 'FAIL', `HTTP ${status}`);
        break;
      }
      finalStatus = json?.data?.status;
      tenantId = json?.data?.tenantId;
      if (finalStatus === 'SUCCEEDED' || finalStatus === 'PERMANENT_FAILURE') break;
    }
    record(
      'Provisioning reaches SUCCEEDED',
      finalStatus === 'SUCCEEDED' ? 'PASS' : 'FAIL',
      `status=${finalStatus} tenant=${tenantId || 'none'}`
    );

    // Me should show membership after provision
    const me = await req('/auth/me', { token });
    const mems = me.json?.data?.memberships || [];
    const hasTenant = mems.some((m) => m.tenantId === tenantId);
    record(
      'Owner membership after provision',
      hasTenant || mems.length > 0 ? 'PASS' : 'FAIL',
      `memberships=${mems.length}`
    );

    // Cross-tenant: create second user/tenant and attempt access
    const email2 = `other_${crypto.randomBytes(3).toString('hex')}@test.local`;
    const reg2 = await req('/auth/register', {
      method: 'POST',
      body: { email: email2, fullName: 'Other Owner', password },
    });
    const token2 = reg2.json?.data?.token;
    if (token2 && tenantId) {
      const cross = await req('/tenant/menu', { token: token2, tenantId });
      record(
        'Cross-tenant menu access denied',
        cross.status === 403 || cross.status === 401 ? 'PASS' : 'FAIL',
        `HTTP ${cross.status}`
      );
    } else {
      record('Cross-tenant menu access denied', 'NOT RUN', 'second user or tenant missing');
    }

    // Super admin required for retry
    const retryAsOwner = await req(`/provisioning/${jobId}/retry`, { method: 'POST', token });
    record(
      'Provisioning retry forbidden for owner',
      retryAsOwner.status === 403 || retryAsOwner.status === 401 ? 'PASS' : 'FAIL',
      `HTTP ${retryAsOwner.status}`
    );

    // Admin without token
    const adminNoAuth = await req('/admin/tenants');
    record(
      'Admin tenants unauthenticated → 401',
      adminNoAuth.status === 401 ? 'PASS' : 'FAIL',
      `HTTP ${adminNoAuth.status}`
    );
  }

  printSummary();
}

function printSummary() {
  console.log('\n========== SUMMARY ==========');
  const counts = { PASS: 0, FAIL: 0, BLOCKED: 0, 'NOT RUN': 0 };
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  for (const [k, v] of Object.entries(counts)) console.log(`${k}: ${v}`);
  const failed = results.filter((r) => r.status === 'FAIL');
  if (failed.length) {
    console.log('\nFailures:');
    failed.forEach((f) => console.log(' -', f.name, f.detail));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
