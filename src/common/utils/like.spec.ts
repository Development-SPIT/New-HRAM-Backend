import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';
import { escapeLike } from './like';

describe('NA-3927 escapeLike', () => {
  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
    ['%_%', '\\%\\_\\%'],
    ['a\\b', 'a\\\\b'],
    ['HQ_1', 'HQ\\_1'],
    ['plain text', 'plain text'],
    ['', ''],
  ])('escapes %j', (input, expected) => {
    expect(escapeLike(input)).toBe(expected);
  });

  it('accepts numbers', () => {
    expect(escapeLike(50)).toBe('50');
  });
});

// Stops the bug coming back: every "%${...}" pattern in src must be escaped.
describe('NA-3927 no unescaped search patterns', () => {
  // already safe, or built only from internal values
  const allowed = ['%${pat}%', '%${escapedSearch}%', '%${normalizedSearch}%'];
  const src = join(__dirname, '..', '..');

  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return files(path);
      return /\.ts$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)
        ? [path]
        : [];
    });

  it('finds none', () => {
    const found: string[] = [];
    for (const file of files(src)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const code = line.trim();
          if (code.startsWith('//') || code.startsWith('*')) return;
          if (!/%\$\{(?!escapeLike\()/.test(code)) return;
          if (allowed.some((ok) => code.includes(ok))) return;
          found.push(`${relative(src, file)}:${i + 1}  ${code}`);
        });
    }
    expect(found).toEqual([]);
  });
});
