/** Behavioural tests for the production JWT helper (not an inline crypto reimplementation). */
import { sign, verify } from '../server/lib/jwt-lite';

const checks: Array<{ name: string; run: () => boolean }> = [
  {
    name: 'valid HS256 token verifies and preserves claims',
    run: () => {
      const token = sign({ sub: 'usr_test', role: 'OWNER' }, 60);
      const payload = verify(token);
      return payload.sub === 'usr_test' && payload.role === 'OWNER' && typeof payload.exp === 'number';
    },
  },
  {
    name: 'tampered payload is rejected',
    run: () => {
      const token = sign({ sub: 'usr_test' }, 60);
      const [header, , signature] = token.split('.');
      const tampered = Buffer.from(JSON.stringify({ sub: 'usr_admin', exp: Math.floor(Date.now() / 1000) + 60 }))
        .toString('base64url');
      try { verify(`${header}.${tampered}.${signature}`); return false; } catch { return true; }
    },
  },
  {
    name: 'malformed token is rejected',
    run: () => { try { verify('not.a.valid.jwt'); return false; } catch { return true; } },
  },
  {
    name: 'wrong signature length is rejected without throwing a runtime type error',
    run: () => {
      const token = sign({ sub: 'usr_test' }, 60);
      const [header, payload] = token.split('.');
      try { verify(`${header}.${payload}.AA`); return false; } catch (e) { return (e as Error).message === 'Invalid signature'; }
    },
  },
  {
    name: 'expired token is rejected with TokenExpiredError',
    run: () => {
      const token = sign({ sub: 'usr_test' }, -1);
      try { verify(token); return false; } catch (e) { return (e as Error).name === 'TokenExpiredError'; }
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    if (check.run()) console.log(`PASS ${check.name}`);
    else { failed++; console.error(`FAIL ${check.name}`); }
  } catch (error) {
    failed++;
    console.error(`FAIL ${check.name}: ${(error as Error).message}`);
  }
}
console.log(`JWT behavioural tests: ${checks.length - failed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
