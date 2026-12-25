/**
 * Pricing / tax unit tests (pure functions; no server, no express).
 * Run: npm run test:pricing   (tsx)
 * Also exercises config.ts startup validation via child processes when `dotenv` is installed;
 * otherwise that part is reported BLOCKED (never PASS).
 */
import { spawnSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import {
  computeTaxMinor, computeOrderTotals, resolveTaxRatePercent, parseTaxRateEnv,
  percentToBasisPoints, IDEMPOTENCY_KEY_MAX_LENGTH,
} from '../server/lib/pricing.ts';

let pass = 0, fail = 0, blocked = 0;
const check = (name: string, ok: boolean, detail = '') => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} [${ok ? 'PASS' : 'FAIL'}] ${name}${!ok && detail ? ' — ' + detail : ''}`); };
const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };

console.log('\n=== default tax (5% when nothing configured) ===');
check('env unset -> 5', parseTaxRateEnv(undefined, 5) === 5);
check('env empty -> 5', parseTaxRateEnv('', 5) === 5);
check('tenant rate unset -> default 5', resolveTaxRatePercent(undefined, 5) === 5);
check('tenant rate null -> default 5', resolveTaxRatePercent(null, 5) === 5);
check('50000 @5% = 2500, total 52500', JSON.stringify(computeOrderTotals(50000, 5)) === JSON.stringify({ subtotalMinor: 50000, taxMinor: 2500, totalMinor: 52500 }));

console.log('\n=== env-configured rate ===');
check("env '12' -> 12", parseTaxRateEnv('12', 5) === 12);
check("env '2.5' -> 2.5, 1000 -> 25", parseTaxRateEnv('2.5', 5) === 2.5 && computeTaxMinor(1000, 2.5) === 25);

console.log('\n=== tenant-specific rate ===');
check('tenant 12 overrides default 5', resolveTaxRatePercent(12, 5) === 12);
check('tenant 12% of 10000 = 1200', computeTaxMinor(10000, 12) === 1200);

console.log('\n=== zero tax ===');
check('tenant 0 is honoured (not treated as unset)', resolveTaxRatePercent(0, 5) === 0);
check("env '0' honoured", parseTaxRateEnv('0', 5) === 0);
check('0% -> tax 0, total = subtotal', JSON.stringify(computeOrderTotals(12345, 0)) === JSON.stringify({ subtotalMinor: 12345, taxMinor: 0, totalMinor: 12345 }));

console.log('\n=== invalid configuration ===');
for (const bad of ['abc', '-1', '101', '5.555', 'NaN', 'Infinity', '1e999']) {
  check(`env '${bad}' rejected`, throws(() => parseTaxRateEnv(bad, 5)));
}
for (const bad of ['5', -1, 101, NaN, Infinity, 5.555, {}, true]) {
  check(`tenant rate ${JSON.stringify(bad)} rejected (no silent fallback)`, throws(() => resolveTaxRatePercent(bad, 5)));
}
check('negative subtotal rejected', throws(() => computeTaxMinor(-1, 5)));
check('fractional subtotal rejected', throws(() => computeTaxMinor(10.5, 5)));

console.log('\n=== rounding (half-up, integer arithmetic) ===');
const cases: [number, number, number][] = [
  [1050, 5, 53],   // 52.5 -> 53
  [1010, 5, 51],   // 50.5 -> 51
  [999, 5, 50],    // 49.95 -> 50
  [10, 5, 1],      // 0.5 -> 1
  [9, 5, 0],       // 0.45 -> 0
  [1, 5, 0],
  [333, 18, 60],   // 59.94 -> 60
  [1, 18, 0],      // 0.18 -> 0
  [3, 18, 1],      // 0.54 -> 1
  [10, 2.5, 0],    // 0.25 -> 0
  [20, 2.5, 1],    // 0.5 -> 1
  [1_000_000_007, 5, 50_000_000], // 50,000,000.35 -> 50,000,000
];
for (const [sub, rate, exp] of cases) {
  const got = computeTaxMinor(sub, rate);
  check(`tax(${sub}, ${rate}%) = ${exp}`, got === exp && Number.isInteger(got), `got ${got}`);
}
check('percentToBasisPoints(0.07) = 7 (no float drift)', percentToBasisPoints(0.07) === 7);
check('percentToBasisPoints(18) = 1800', percentToBasisPoints(18) === 1800);
check('totals always integers over a sweep', (() => {
  for (let sub = 0; sub < 3000; sub++) for (const r of [0, 2.5, 5, 12, 18, 28]) {
    const t = computeOrderTotals(sub, r);
    if (!Number.isInteger(t.taxMinor) || !Number.isInteger(t.totalMinor) || t.totalMinor !== sub + t.taxMinor) return false;
  }
  return true;
})());
check('idempotency key limit documented as 128', IDEMPOTENCY_KEY_MAX_LENGTH === 128);

console.log('\n=== config.ts startup validation (child process) ===');
{
  const here = path.dirname(fileURLToPath(import.meta.url));
  const cfg = path.resolve(here, '../server/config.ts');
  // Windows: `node_modules/.bin/tsx` is a shell shim — spawnSync cannot execute it
  // without a shell (ENOENT), so run the tsx CLI through node when it is available.
  const tsxCli = path.resolve(here, '../../node_modules/tsx/dist/cli.mjs');
  const hasTsxCli = fs.existsSync(tsxCli);
  const tsxCmd = hasTsxCli ? process.execPath : 'tsx';
  const tsxArgs = hasTsxCli ? [tsxCli] : [];
  const probe = (env: Record<string, string>) => spawnSync(tsxCmd, [...tsxArgs, '-e', `import('${pathToFileURL(cfg).href}').then(m=>console.log('RATE='+m.CONFIG.restaurantTaxRatePercent))`], { env: { ...process.env, ...env }, encoding: 'utf-8', timeout: 60000 });
  const first = probe({});
  if (/Cannot find package 'dotenv'|ERR_MODULE_NOT_FOUND.*dotenv/.test(first.stderr || '')) {
    blocked++;
    console.log("  · [BLOCKED] config.ts startup checks: 'dotenv' is not installed in this environment");
  } else {
    check('default boots with RATE=5', /RATE=5/.test(first.stdout || ''), first.stderr?.slice(0, 200));
    check("RESTAURANT_TAX_RATE_PERCENT=12 -> RATE=12", /RATE=12/.test(probe({ RESTAURANT_TAX_RATE_PERCENT: '12' }).stdout || ''));
    const badRun = probe({ RESTAURANT_TAX_RATE_PERCENT: 'abc' });
    check('invalid env aborts startup (non-zero exit)', badRun.status !== 0 && /RESTAURANT_TAX_RATE_PERCENT/.test(badRun.stderr || ''));
  }
}

console.log(`\nPASS: ${pass}  FAIL: ${fail}  BLOCKED: ${blocked}`);
process.exit(fail ? 1 : 0);
