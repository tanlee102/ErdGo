/** Keep optional sample vocabulary outside all ordinary editing/static import paths. */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sourceRoot = path.resolve('src');
const resolveModule = (owner, specifier) => {
    if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return null;
    const clean = specifier.replace(/\?(?:worker|url)$/, '');
    const base = clean.startsWith('@/') ? path.join(sourceRoot, clean.slice(2)) : path.resolve(path.dirname(owner), clean);
    return [base, `${base}.js`, `${base}.jsx`, `${base}/index.js`, `${base}/index.jsx`]
        .find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
};

function staticModules(entry) {
    const visited = new Set();
    const pending = [path.join(sourceRoot, entry)];
    while (pending.length) {
        const current = pending.pop();
        if (visited.has(current)) continue;
        visited.add(current);
        const text = fs.readFileSync(current, 'utf8');
        // Dynamic imports are the deliberate user-action boundary. Do not
        // follow them when measuring what an ordinary module must load.
        const patterns = [
            /^\s*import\s+[^;'"()]*?\s+from\s+['"]([^'"]+)['"]/gm,
            /^\s*import\s+['"]([^'"]+)['"]/gm,
            /^\s*export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/gm,
        ];
        for (const pattern of patterns) for (const match of text.matchAll(pattern)) {
            const dependency = resolveModule(current, match[1]);
            if (dependency && /\.jsx?$/.test(dependency)) pending.push(dependency);
        }
    }
    return [...visited].map(file => path.relative(sourceRoot, file));
}

const vocabularyModules = ['sampleDataCatalog.js', 'sampleDataLocale.js', 'sampleDataDomains.js', 'sampleDataValues.js', 'sampleData.js'];
describe('sample data loading boundaries', () => {
    it.each([
        'main.jsx', 'pages/EditorPage.jsx',
        'features/data-view/components/TableViewer/index.jsx',
        'features/query-view/components/QueryViewer/index.jsx',
        'features/data-view/lib/dataGridEdits.js',
        'features/data-view/components/SampleDataDialog/index.jsx',
        'features/data-view/lib/sampleDataSchema.js',
        'features/data-view/lib/sampleDataGenerators.js',
    ])('%s never statically loads generation code or value pools', entry => {
        const loaded = staticModules(entry);
        expect(loaded.filter(file => vocabularyModules.includes(path.basename(file)))).toEqual([]);
    });

    it('keeps dialog choices out of ordinary grid validation and schema inspection', () => {
        for (const entry of ['features/data-view/lib/dataGridEdits.js', 'features/data-view/lib/sampleDataSchema.js']) {
            expect(staticModules(entry).map(file => path.basename(file))).not.toContain('sampleDataGenerators.js');
        }
    });

    it('proves the graph walker detects the actual worker generation dependencies', () => {
        const loaded = staticModules('features/data-view/lib/sampleData.js').map(file => path.basename(file));
        for (const module of vocabularyModules) expect(loaded).toContain(module);
    });
});
