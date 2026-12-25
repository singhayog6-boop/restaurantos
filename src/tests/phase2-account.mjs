// E2E: profile update + change-password endpoints.
import crypto from 'crypto';
const BASE = process.env.API_BASE || 'http://127.0.0.1:3120/api';
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => { if (cond) { pass++; console.log(`  ✓ ${label} ${extra}`); } else { fail++; console.log(`  ✗ ${label} ${extra}`); } };
async function req(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, json };
}

const uniq = Date.now().toString(36);

(async () => {
  console.log('--- register ---');
  const email = `acct_${uniq}@test.local`;
  const reg = await req('/auth/register', { method: 'POST', body: { email, fullName: 'Account Owner', password: 'SecurePass1!', phone: '+911234567890' } });
  ok('register 201', reg.status === 201, `status=${reg.status}`);
  const token = reg.json?.data?.token;
  ok('token issued', !!token);

  console.log('--- profile update ---');
  const upd = await req('/auth/profile', { method: 'PATCH', token, body: { fullName: 'Renamed ' + uniq, phone: '+919999999999' } });
  ok('profile 200', upd.status === 200, `status=${upd.status}`);
  ok('fullName updated', upd.json?.data?.fullName === 'Renamed ' + uniq, `got=${upd.json?.data?.fullName}`);
  ok('no passwordHash leaked', upd.json?.data?.passwordHash === undefined);
  const me = await req('/auth/me', { token });
  ok('me reflects new name', me.json?.data?.user?.fullName === `Renamed ${uniq}`);

  console.log('--- profile guards ---');
  const emptyName = await req('/auth/profile', { method: 'PATCH', token, body: { fullName: '   ' } });
  ok('blank name 400', emptyName.status === 400, `status=${emptyName.status}`);
  const noFields = await req('/auth/profile', { method: 'PATCH', token, body: {} });
  ok('no fields 400', noFields.status === 400, `status=${noFields.status}`);
  const unauth = await req('/auth/profile', { method: 'PATCH', body: { fullName: 'X' } });
  unauth.status = unauth.status;
  ok('unauth 401', unauth.status === 401, `status=${unauth.status}`);

  console.log('--- change password ---');
  const wrongCur = await req('/auth/change-password', { method: 'POST', token, body: { currentPassword: 'WrongPass1!', newPassword: 'NewPass123!' } });
  ok('wrong current 401', wrongCur.status === 401, `status=${wrongCur.status}`);
  const weak = await req('/auth/change-password', { method: 'POST', token, body: { currentPassword: 'SecurePass1!', newPassword: 'short' } });
  ok('weak new pw 400', weak.status === 400, `status=${weak.status}`);
  const same = await req('/auth/change-password', { method: 'POST', token, body: { currentPassword: 'SecurePass1!', newPassword: 'SecurePass1!' } });
  ok('same pw 400', same.status === 400, `status=${same.status}`);
  const good = await req('/auth/change-password', { method: 'POST', token, body: { currentPassword: 'SecurePass1!', newPassword: 'NewPass123!' } });
  ok('valid change 200', good.status === 200, `status=${good.status}`);
  const oldLogin = await req('/auth/login', { method: 'POST', body: { email, password: 'SecurePass1!' } });
  ok('old password rejected', oldLogin.status === 401, `status=${oldLogin.status}`);
  const newLogin = await req('/auth/login', { method: 'POST', body: { email, password: 'NewPass123!' } });
  ok('new password accepted', newLogin.status === 200, `status=${newLogin.status}`);

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
