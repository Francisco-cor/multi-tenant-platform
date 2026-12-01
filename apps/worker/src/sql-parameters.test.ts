import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sourceRoot = fileURLToPath(new URL('.', import.meta.url));

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await sourceFiles(path)));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

/**
 * Drizzle serialises a JS array interpolation as a row tuple, so
 * `= any(${ids}::uuid[])` compiles to `any(($1, $2)::uuid[])` and every call
 * fails with 42846 (`cannot cast type record to uuid[]`). Bind an IN list
 * instead: `sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)`.
 *
 * This guard scans the worker sources so the pattern cannot come back through
 * a new job. See B-02 in the 2026-12-01 backend findings.
 */
describe('SQL parameter binding', () => {
  it('never interpolates a JS array into `= any(...)`', async () => {
    const offenders: string[] = [];
    for (const path of await sourceFiles(sourceRoot)) {
      if (path.endsWith('.test.ts')) continue;
      const lines = (await readFile(path, 'utf8')).split('\n');
      lines.forEach((line, index) => {
        // Comments explain the pattern; only executable SQL matters here.
        const code = line.replace(/\/\/.*$/, '');
        if (/any\s*\(\s*\$\{/.test(code)) {
          offenders.push(`${relative(sourceRoot, path)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
