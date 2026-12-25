import * as fs from 'fs';
import * as path from 'path';
import { scanRawErrorMessages } from './error-message-scan';

/**
 * Raw error.message audit.
 *
 * A caught error's `.message` can contain SQL, table or schema names. Send it to the browser
 * through safeErrorMessage(error, 'fallback') instead (src/common/errors/safe-error-message.ts).
 * Logging with console.* / logger.* is fine.
 *
 *  - New raw use not in the baseline  -> test FAILS. Fix: wrap it in safeErrorMessage().
 *  - Baseline entry that no longer exists -> test FAILS until removed, so the list only shrinks.
 *
 * Rewrite the baseline:  UPDATE_ERROR_BASELINE=1 npx jest src/common/errors/error-message-audit
 */
const SRC = path.resolve(__dirname, '..', '..');
const BASELINE = path.join(__dirname, 'error-message-baseline.json');

describe('raw error.message audit', () => {
  const found = scanRawErrorMessages(SRC);
  const foundKeys = Array.from(new Set(found.map((r) => r.key))).sort();

  if (process.env.UPDATE_ERROR_BASELINE === '1') {
    fs.writeFileSync(BASELINE, JSON.stringify(foundKeys, null, 2) + '\n');
  }
  const baseline: string[] = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));

  it('scans source files', () => {
    expect(fs.existsSync(SRC)).toBe(true);
  });

  it('has no new raw error.message in responses', () => {
    const known = new Set(baseline);
    expect(foundKeys.filter((k) => !known.has(k))).toEqual([]);
  });

  it('baseline has no stale entries', () => {
    const now = new Set(foundKeys);
    expect(baseline.filter((k) => !now.has(k))).toEqual([]);
  });
});
