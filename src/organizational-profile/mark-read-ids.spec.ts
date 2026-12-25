import { readFileSync } from 'fs';
import { join } from 'path';
import { parseMarkReadIds } from './mark-read-ids';

describe('NA-3903 parseMarkReadIds', () => {
  it('keeps one id', () => {
    expect(parseMarkReadIds(5)).toBe(5);
    expect(parseMarkReadIds('5')).toBe(5);
  });

  it('keeps a list of ids', () => {
    expect(parseMarkReadIds([5, '6'])).toEqual([5, 6]);
  });

  it.each([
    [undefined],
    [null],
    [0],
    [''],
    [[]],
    ['abc'],
    [-1],
    [1.5],
    [true],
    [[1, 0]],
    [[1, null]],
    [{}],
    [2147483648],
  ])('refuses %j with 400', (ids) => {
    expect(() => parseMarkReadIds(ids)).toThrow(
      expect.objectContaining({ status: 400 }),
    );
  });

  // Source check only: the controller needs the whole app to load.
  it('is used by the mark-read route before anything is marked', () => {
    const source = readFileSync(
      join(__dirname, 'organizational-profile.controller.ts'),
      'utf8',
    );
    const route = source.slice(source.indexOf("@Post('mark-read')"));
    const check = route.indexOf('parseMarkReadIds(body?.ids)');
    expect(check).toBeGreaterThan(0);
    expect(route.indexOf('notificationService.markAsRead')).toBeGreaterThan(
      check,
    );
    expect(route).not.toMatch(/^\s*body\.ids,\s*$/m);
  });
});
