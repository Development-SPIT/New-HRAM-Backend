import * as fs from 'fs';
import * as path from 'path';
import { scanRoutesWithoutPermission } from './route-permission-scan';

/**
 * Route permission audit.
 *
 * PermissionGuard lets any logged-in user through a route that has no
 * @RequirePermission. This test lists every such route and compares it with
 * route-permission-baseline.json (the routes reviewed so far).
 *
 *  - New route without @RequirePermission and not in the baseline -> test FAILS.
 *    Fix: add @RequirePermission, or (if login-only is really intended) add the key to the baseline.
 *  - A baseline route that now has @RequirePermission (or was removed) -> test FAILS
 *    until you remove it from the baseline, so the list only ever shrinks.
 *
 * To rewrite the baseline:  UPDATE_ROUTE_BASELINE=1 npx jest src/auth/route-permission-audit
 */
const SRC = path.resolve(__dirname, '..');
const BASELINE = path.join(__dirname, 'route-permission-baseline.json');

describe('route permission audit', () => {
  const found = scanRoutesWithoutPermission(SRC);
  const foundKeys = Array.from(new Set(found.map((r) => r.key))).sort();

  if (process.env.UPDATE_ROUTE_BASELINE === '1') {
    fs.writeFileSync(BASELINE, JSON.stringify(foundKeys, null, 2) + '\n');
  }
  const baseline: string[] = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));

  it('finds controllers', () => {
    expect(found.length).toBeGreaterThan(0);
  });

  it('has no new route without @RequirePermission', () => {
    const known = new Set(baseline);
    const added = foundKeys.filter((k) => !known.has(k));
    expect(added).toEqual([]);
  });

  it('baseline has no stale entries (now protected or removed)', () => {
    const now = new Set(foundKeys);
    const stale = baseline.filter((k) => !now.has(k));
    expect(stale).toEqual([]);
  });
});
