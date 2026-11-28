/** Wide-row validation keeps complete atomic diagnostics and mutable-session semantics. */
import { describe, expect, it } from 'vitest';
import { createSqlExecutor } from '@/features/data-view/lib/sqlExecutor';

describe('wide Data validation', () => {
    it.each(['postgres', 'mysql', 'mssql', 'sqlite'])('retains every wide %s row, required-field diagnostic and statement atomicity', dialect => {
        const executor = createSqlExecutor({ dialect });
        const columns = Array.from({ length: 48 }, (_, i) => `c${i}`);
        const values = columns.map((_, i) => i);
        const result = executor.execute(`CREATE TABLE wide(${columns.map(name => `${name} INT NOT NULL`).join(',')}); INSERT INTO wide VALUES(${values});`);
        expect(result.log.filter(entry => entry.type === 'error')).toEqual([]);
        expect(result.tables.get('wide').rows).toEqual([Object.fromEntries(columns.map((name, i) => [name, i]))]);
        const invalid = [...values]; invalid[0] = 'NULL'; invalid[47] = 'NULL';
        const failed = executor.execute(`INSERT INTO wide VALUES(${values.map(value => value + 1)}),(${invalid});`);
        expect(failed.tables.get('wide').rows).toHaveLength(1);
        const errors = failed.log.filter(entry => entry.type === 'error').map(entry => entry.message).join('\n');
        expect(errors).toContain('NOT NULL column "c0"');
        expect(errors).toContain('NOT NULL column "c47"');
        executor.execute(`UPDATE wide SET c47=99 WHERE c0=0;`);
        expect(executor.tables.get('wide').rows[0].c47).toBe(99);
    });
});
