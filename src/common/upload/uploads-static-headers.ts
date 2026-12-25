import * as path from 'path';

/** Types that a browser could run or render as a page if opened directly. */
const ACTIVE_TYPES = new Set(['.svg', '.svgz', '.html', '.htm', '.xhtml', '.shtml', '.xml', '.js', '.mjs']);

/**
 * Response headers for files served from `/uploads`:
 *  - never let the browser guess a type (`nosniff`);
 *  - an old SVG / HTML / XML / JS file that is already on disk is sent as a
 *    download with a locked-down policy, so opening its link cannot run code.
 *    (`<img src>` still shows an SVG; the policy only matters for a direct visit.)
 * Used as the `setHeaders` option of `express.static`.
 */
export function uploadsStaticHeaders(res: { setHeader(name: string, value: string): unknown }, filePath: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (ACTIVE_TYPES.has(path.extname(filePath).toLowerCase())) {
    res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
}
