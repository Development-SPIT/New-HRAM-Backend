import { readFileSync } from 'fs';
import { join } from 'path';
import { normalizeImportPhone } from './import-phone';

describe('NA-3843 normalizeImportPhone', () => {
  it.each([
    ['9876543210', '9876543210'],
    [9876543210, '9876543210'],
    ['+919876543210', '9876543210'],
    ['+91 98765-43210', '9876543210'],
    ['9198765432', '9198765432'],
  ])('accepts %j', (input, phone) => {
    expect(normalizeImportPhone(input)).toEqual({ valid: true, phone });
  });

  it.each([[''], ['   '], [null], [undefined]])('allows blank %j', (input) => {
    expect(normalizeImportPhone(input)).toEqual({ valid: true, phone: null });
  });

  it.each([
    ['987654321'],
    ['98765432101'],
    ['5876543210'],
    ['98765abcde'],
    ['919876543210'],
    ['+449876543210'],
  ])('refuses %j', (input) => {
    expect(normalizeImportPhone(input).valid).toBe(false);
  });

  // Source check only: the import method needs the whole database to run.
  it('is used by the import before the user is saved', () => {
    const source = readFileSync(
      join(__dirname, 'services', 'user-import-export.service.ts'),
      'utf8',
    );
    const start = source.indexOf('async bulkCreateUsers');
    const check = source.indexOf('normalizeImportPhone(', start);
    const save = source.indexOf('phone_number: dto.phone_number', start);
    expect(check).toBeGreaterThan(start);
    expect(save).toBeGreaterThan(check);
  });
});
