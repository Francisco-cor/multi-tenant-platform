import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const runIntegration = process.env.RUN_DB_INTEGRATION === '1' && Boolean(process.env.DATABASE_URL);
const suite = runIntegration ? describe : describe.skip;
const migrationsRoot = fileURLToPath(new URL('../migrations/', import.meta.url));
const migrationKinds = ['schema', 'data', 'indexes'] as const;

interface MigrationSource {
  id: string;
  code: string;
}

/** Comments are stripped so a commented-out constraint is not counted. */
function stripComments(raw: string): string {
  return raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
}

function addedConstraintNames(code: string): string[] {
  const names = [
    ...code.matchAll(/\badd\s+constraint\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi),
  ].map((match) => match[1]!);
  // indexes/0007 and schema/0036 build their DDL with format(%I). The values
  // lists in 0007 are the only place where those names are written literally.
  if (/add\s+constraint\s+%I/i.test(code)) {
    for (const match of code.matchAll(/\('([a-z_][a-z0-9_]*)',\s*'([a-z_][a-z0-9_]*)',\s*'/g)) {
      names.push(match[2]!);
    }
  }
  return names;
}

function droppedConstraintNames(code: string): string[] {
  return [
    ...code.matchAll(/\bdrop\s+constraint\s+(?:if\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi),
  ].map((match) => match[1]!);
}

async function readMigrationSources(): Promise<MigrationSource[]> {
  const files: MigrationSource[] = [];
  for (const kind of migrationKinds) {
    const directory = join(migrationsRoot, kind);
    let entries;
    try {
      entries = await readdir(directory);
    } catch {
      continue;
    }
    for (const name of entries.filter((entry) => entry.endsWith('.sql')).sort()) {
      files.push({
        id: `${kind}/${name}`,
        code: stripComments(await readFile(join(directory, name), 'utf8')),
      });
    }
  }
  return files;
}

interface ForeignKeyRow {
  conname: string;
  table_name: string;
  referenced_table: string;
  columns: string[];
  referenced_columns: string[];
  convalidated: boolean;
}

suite('migration catalog invariants', () => {
  let admin: ReturnType<typeof postgres> | null = null;

  beforeAll(() => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL required');
    admin = postgres(connectionString, { max: 1, prepare: false });
  });

  afterAll(async () => {
    if (admin) await admin.end({ timeout: 5 }).catch(() => undefined);
  });

  it('gives every explicitly added constraint a single owning migration', async () => {
    const sources = await readMigrationSources();
    const owner = new Map<string, string>();
    const violations: string[] = [];

    for (const source of sources) {
      // A drop retires the name for the next owner: either an expand-contract
      // replace or 0036 handing the reservation FK back to 0007 on a fresh
      // install. Without a drop, a second add is the B-03 collision.
      const dropped = new Set(droppedConstraintNames(source.code));
      for (const name of dropped) owner.delete(name);
      for (const name of addedConstraintNames(source.code)) {
        const previous = owner.get(name);
        if (previous) {
          violations.push(
            `${name}: added by ${previous} and ${source.id} without an intervening drop`,
          );
        }
        owner.set(name, source.id);
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps every tenant FK composite, cross-tenant-proof and validated', async () => {
    if (!admin) throw new Error('admin required');
    const rows = await admin.unsafe<ForeignKeyRow[]>(`
      select c.conname,
             c.conrelid::regclass::text as table_name,
             c.confrelid::regclass::text as referenced_table,
             array(
               select a.attname
               from unnest(c.conkey) with ordinality as k(attnum, ord)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
               order by k.ord
             ) as columns,
             array(
               select a.attname
               from unnest(c.confkey) with ordinality as k(attnum, ord)
               join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum
               order by k.ord
             ) as referenced_columns,
             c.convalidated
      from pg_constraint c
      where c.contype = 'f'
        and c.connamespace = 'public'::regnamespace
      order by c.conname
    `);
    const tenantTables = new Set(
      (
        await admin.unsafe<{ table_name: string }[]>(`
          select table_name
          from information_schema.columns
          where table_schema = 'public' and column_name = 'tenant_id'
        `)
      ).map((row) => row.table_name),
    );

    const violations: string[] = [];
    for (const row of rows) {
      if (!row.convalidated) {
        violations.push(`${row.conname}: NOT VALID`);
      }
      if (!tenantTables.has(row.table_name) || !tenantTables.has(row.referenced_table)) {
        continue;
      }
      if (row.columns[0] !== 'tenant_id' || row.referenced_columns[0] !== 'tenant_id') {
        violations.push(
          `${row.conname}: ${row.table_name}(${row.columns.join(', ')}) -> ` +
            `${row.referenced_table}(${row.referenced_columns.join(', ')}) is not tenant-composite`,
        );
      }
    }

    const orderFk = rows.find((row) => row.conname === 'inventory_reservations_order_fk');
    expect(orderFk, 'inventory_reservations_order_fk must exist').toBeDefined();
    expect(orderFk?.columns).toEqual(['tenant_id', 'order_id']);
    expect(orderFk?.referenced_columns).toEqual(['tenant_id', 'id']);
    expect(orderFk?.convalidated).toBe(true);
    expect(violations).toEqual([]);
  });
});
