/** Cascade graph optimizations retain scoring semantics without recursive walks. */
import { describe, expect, it } from 'vitest';
import { scoreErdSchema } from '@/lib/schemaQualityScore.js';

function graphSchema(names, pairs) {
    return {
        tables: names.map(name => ({ name, columns: [
            { name: 'id', type: 'INT', constraints: ['PK'], pk: true },
            { name: 'ref', type: 'INT', constraints: ['IDX'] },
        ] })),
        relations: pairs.map(([from, to, options = {}]) => ({
            from: { table: names[from], column: 'ref' },
            to: { table: names[to], column: 'id' },
            fromCard: '0..n', toCard: '0..1',
            actions: { onDelete: 'CASCADE' },
            ...options,
        })),
    };
}

function cascadeFinding(result) {
    return result.findings.find(item => item.code === 'cascade_delete_cycle');
}

function score(schema) {
    return scoreErdSchema(schema, { relationshipCandidates: [] });
}

describe('cascade delete graph scoring', () => {
    it('matches transitive-closure cycle membership for every three-node directed graph', () => {
        const names = ['auth.users', 'billing.orders', 'audit.entries'];
        for (let mask = 0; mask < 512; mask++) {
            const pairs = [];
            const reachable = Array.from({ length: 3 }, () => Array(3).fill(false));
            for (let from = 0; from < 3; from++) for (let to = 0; to < 3; to++) {
                if (!(mask & (1 << (from * 3 + to)))) continue;
                pairs.push([from, to]);
                reachable[from][to] = true;
            }
            // Independent fixed-size transitive closure, not a DFS/SCC oracle.
            for (let via = 0; via < 3; via++) for (let from = 0; from < 3; from++) for (let to = 0; to < 3; to++) {
                reachable[from][to] ||= reachable[from][via] && reachable[via][to];
            }
            const cycleCount = pairs.filter(([from, to]) => from === to || reachable[to][from]).length;
            const result = score(graphSchema(names, pairs));
            expect(result.stats.cascadeCycleDetected, `graph ${mask}`).toBe(cycleCount > 0);
            expect(cascadeFinding(result)?.title, `graph ${mask}`).toBe(cycleCount
                ? `${cycleCount} cascading relationship${cycleCount === 1 ? '' : 's'} in a delete cycle`
                : undefined);
            const lifecycle = result.categories.find(item => item.id === 'lifecycleSafety');
            expect(lifecycle.factor, `graph ${mask}`).toBe(pairs.length
                ? Math.round((1 - 0.75 * cycleCount / pairs.length) * 1000) / 1000
                : null);
        }
    });

    it('keeps only cyclic cascade groups across parallel, disconnected and non-cascade links', () => {
        const source = graphSchema(['auth.users', 'billing.orders', 'logs.events', 'archive.items', 'self.nodes'], [
            [0, 1], [1, 0],
            [0, 1, { relationGroup: 'second-users-order' }],
            [2, 3],
            [3, 2, { actions: { onDelete: 'SET NULL', onUpdate: 'CASCADE' } }],
            [4, 4],
        ]);
        const result = score(source);
        expect(cascadeFinding(result).title).toBe('4 cascading relationships in a delete cycle');
        expect(result.stats.cascadeCycleDetected).toBe(true);
        expect(result.categories.find(item => item.id === 'lifecycleSafety').factor).toBe(0.5);
        expect(result.capApplied).toMatchObject({ cap: 79 });
        expect(score({ ...source, relations: [...source.relations].reverse() })).toEqual(result);
    });

    it('observes edge action changes on subsequent calls without retaining graph state', () => {
        const source = graphSchema(['a', 'b'], [[0, 1], [1, 0]]);
        const initial = score(source);
        expect(cascadeFinding(initial).title).toBe('2 cascading relationships in a delete cycle');
        source.relations[1].actions.onDelete = 'RESTRICT';
        expect(cascadeFinding(score(source))).toBeUndefined();
        source.relations[1].actions.onDelete = ' cascade ';
        expect(score(source)).toEqual(initial);
        expect(cascadeFinding(initial).title).toBe('2 cascading relationships in a delete cycle');
    });

    it('scores a deep cascade chain without depending on the JavaScript recursion limit', () => {
        // Unresolved endpoints are still valid structural-review input. Keeping
        // one actual table isolates the graph depth from table-lookup costs.
        const source = graphSchema(['root'], []);
        source.relations = Array.from({ length: 12_000 }, (_, i) => ({
            from: { table: `chain.${i}`, column: 'ref' },
            to: { table: `chain.${i + 1}`, column: 'id' },
            fromCard: '0..n', toCard: '0..1', actions: { onDelete: 'CASCADE' },
        }));
        const result = score(source);
        expect(result.stats.cascadeCycleDetected).toBe(false);
        expect(cascadeFinding(result)).toBeUndefined();
        source.relations.push({
            from: { table: 'chain.12000', column: 'ref' },
            to: { table: 'chain.0', column: 'id' },
            fromCard: '0..n', toCard: '0..1', actions: { onDelete: 'CASCADE' },
        });
        expect(cascadeFinding(score(source)).title).toBe('12001 cascading relationships in a delete cycle');
    });
});
