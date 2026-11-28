/** Defines the structured protocol exchanged between the editor and AI providers. */
import { describe, expect, it } from 'vitest';
import { createAiTabDiffReview } from '@/features/editor/lib/aiTabDiff';
import { createAiTabWorkspace } from '@/features/editor/lib/aiTabProtocol';
import { parseResponse } from '@/features/editor/lib/diffParser';

function tab(id, title, sql, isInactive = false) {
    return { id, title, sql, createdAt: 1, isInactive };
}

describe('AI tab workspace protocol', () => {
    it.each(['', 'END'])('fills an empty tab safely with the search marker %j', search => {
        const sql = 'CREATE TABLE users (id INT);';
        const review = createAiTabDiffReview({
            tabs: [tab('blank', 'Schema', '')], preferredTabId: 'blank', suggestedSql: '',
            tabChanges: { updates: [{ tabId: 'blank', diffs: [{ search, replace: sql }] }], actions: [] },
        });
        expect(review.mode).toBe('tabs');
        expect(review.getPreviewTabs(new Set(), new Set())[0].sql).toBe(sql);
    });

    it('still rejects empty searches in populated tabs instead of guessing an insertion point', () => {
        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'SELECT 1;')], preferredTabId: 'schema', suggestedSql: '',
            tabChanges: { updates: [{ tabId: 'schema', diffs: [{ search: '', replace: 'SELECT 2;' }] }], actions: [] },
        });
        expect(review.mode).toBe('invalid');
    });

    it('omits inactive drafts from the AI workspace and selects an active fallback tab', () => {
        const workspace = createAiTabWorkspace([
            tab('users', 'Users', 'CREATE TABLE users (id INT);'),
            tab('scratch', 'Scratch', '-- notes', true),
        ], 'scratch');

        expect(workspace).toEqual({
            version: 1,
            activeTabId: 'users',
            tabs: [
                { id: 'users', title: 'Users', order: 0, isInactive: false, sql: 'CREATE TABLE users (id INT);' },
            ],
        });
    });

    it('parses ordered tab-local updates and tab actions without treating them as a global diff', () => {
        const result = parseResponse(`
<tab_changes>
<rename_tab id="orders">Order history</rename_tab>
<update_tab id="users"><diff><search>CREATE TABLE users (id INT);</search><replace>CREATE TABLE users (id INT, email TEXT);</replace></diff></update_tab>
<create_tab title="Invoices" after="orders" inactive="false"><sql>CREATE TABLE invoices (id INT);</sql></create_tab>
<move_tab id="users" after="orders" />
<set_inactive id="orders" value="true" />
<move_statements source="users" statement="INSERT" title="Sample Data" after="users" inactive="false" />
</tab_changes>
Updated the workspace.
`);

        expect(result).toMatchObject({ hasDiffs: false, hasTabChanges: true, explanation: 'Updated the workspace.' });
        expect(result.tabChanges.updates).toEqual([
            {
                tabId: 'users',
                diffs: [{ search: 'CREATE TABLE users (id INT);', replace: 'CREATE TABLE users (id INT, email TEXT);' }],
            },
        ]);
        expect(result.tabChanges.actions.map((action) => action.type)).toEqual(['rename', 'create', 'move', 'setInactive', 'moveStatementsToNewTab']);
        expect(result.tabChanges.actions[1]).toMatchObject({ title: 'Invoices', afterTabId: 'orders', sql: 'CREATE TABLE invoices (id INT);' });
        expect(result.tabChanges.actions[4]).toMatchObject({ sourceTabId: 'users', statementType: 'INSERT', title: 'Sample Data', afterTabId: 'users' });
    });

    it('parses move-statements model variants with XML-escaped attributes', () => {
        const result = parseResponse(`
<tab_changes>
<move_statements source="schema" type="INSERT INTO" title="Seed &amp; sample data" inactive="true" />
<move_statements source_title="Schema" statement="INSERT" title="More seed data" after_title="Notes" inactive="false" />
</tab_changes>
Moved seed data.
`);

        expect(result).toMatchObject({ hasTabChanges: true, explanation: 'Moved seed data.' });
        expect(result.tabChanges.actions).toEqual([
            {
                type: 'moveStatementsToNewTab',
                sourceTabId: 'schema',
                title: 'Seed & sample data',
                afterTabId: 'schema',
                isInactive: true,
                statementType: 'INSERT INTO',
            },
            {
                type: 'moveStatementsToNewTab',
                sourceTabTitle: 'Schema',
                title: 'More seed data',
                afterTabTitle: 'Notes',
                isInactive: false,
                statementType: 'INSERT',
            },
        ]);
    });

    it('keeps tab SQL diffs and tab actions independently reviewable', () => {
        const tabs = [
            tab('users', 'Users', 'CREATE TABLE users (id INT);'),
            tab('orders', 'Orders', 'CREATE TABLE orders (id INT);'),
        ];
        const review = createAiTabDiffReview({
            tabs,
            preferredTabId: 'users',
            suggestedSql: '',
            tabChanges: {
                updates: [
                    {
                        tabId: 'users',
                        diffs: [{ search: 'CREATE TABLE users (id INT);', replace: 'CREATE TABLE users (id INT, email TEXT);' }],
                    },
                ],
                actions: [
                    { type: 'create', title: 'Invoices', afterTabId: 'orders', isInactive: false, sql: 'CREATE TABLE invoices (id INT);' },
                    { type: 'rename', tabId: 'orders', title: 'Purchases' },
                ],
            },
        });

        expect(review.mode).toBe('tabs');
        expect(review.getDisplayData('users', new Set(), new Set()).code).toContain('email TEXT');
        expect(review.getDisplayData('orders', new Set(), new Set()).code).toBe(tabs[1].sql);
        expect(review.getTabActions(new Set(), new Set()).map((action) => action.status)).toEqual(['pending', 'pending']);

        const usersSqlBlock = review.getAllBlocks().find((block) => block.tabId === 'users' && block.kind === 'sql');
        const createAction = review.getTabActions(new Set(), new Set()).find((action) => action.type === 'create');
        const accepted = new Set([usersSqlBlock.id, createAction.id]);
        const nextTabs = review.applySelectedChanges(accepted);

        expect(nextTabs).toEqual([
            expect.objectContaining({ id: 'users', sql: 'CREATE TABLE users (id INT, email TEXT);', title: 'Users' }),
            expect.objectContaining({ id: 'orders', sql: 'CREATE TABLE orders (id INT);', title: 'Orders' }),
            expect.objectContaining({ title: 'Invoices', sql: 'CREATE TABLE invoices (id INT);', isInactive: false }),
        ]);
    });

    it('requires tab-local SQL diffs to have a single exact search target', () => {
        const repeatedSql = [
            'CREATE TABLE audit_log (id INT, note TEXT);',
            'CREATE TABLE archive_log (id INT, note TEXT);',
        ].join('\n');

        const ambiguousReview = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', repeatedSql)],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [{ tabId: 'schema', diffs: [{ search: 'id INT, note TEXT', replace: 'id BIGINT, note TEXT' }] }],
                actions: [],
            },
        });
        const whitespaceChangedReview = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (\n  id INT\n);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [{ tabId: 'schema', diffs: [{ search: 'CREATE TABLE users (\nid INT\n);', replace: 'CREATE TABLE users (\n  id BIGINT\n);' }] }],
                actions: [],
            },
        });
        const exactReview = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [{ tabId: 'schema', diffs: [{ search: 'CREATE TABLE users (id INT);', replace: 'CREATE TABLE users (id BIGINT);' }] }],
                actions: [],
            },
        });

        expect(ambiguousReview.mode).toBe('invalid');
        expect(ambiguousReview.reviewError).toMatch(/appears more than once/i);
        expect(whitespaceChangedReview.mode).toBe('invalid');
        expect(whitespaceChangedReview.reviewError).toMatch(/not an exact match/i);
        expect(exactReview.mode).toBe('tabs');
        expect(exactReview.getDisplayData('schema', new Set(), new Set()).code).toContain('id BIGINT');
    });

    it('rejects direct AI SQL changes against inactive drafts as a final engine safeguard', () => {
        const inactiveTab = tab('draft', 'Private draft', 'CREATE TABLE drafts (id INT);', true);
        const updateReview = createAiTabDiffReview({
            tabs: [inactiveTab],
            preferredTabId: 'draft',
            suggestedSql: '',
            tabChanges: {
                updates: [{ tabId: 'draft', diffs: [{ search: 'CREATE TABLE drafts (id INT);', replace: 'CREATE TABLE drafts (id BIGINT);' }] }],
                actions: [],
            },
        });
        const moveReview = createAiTabDiffReview({
            tabs: [inactiveTab],
            preferredTabId: 'draft',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [{ type: 'moveStatementsToNewTab', sourceTabId: 'draft', statementType: 'INSERT', title: 'Seed data', isInactive: false }],
            },
        });

        expect(updateReview.mode).toBe('invalid');
        expect(updateReview.reviewError).toMatch(/inactive tab/i);
        expect(moveReview.mode).toBe('invalid');
        expect(moveReview.reviewError).toMatch(/inactive tab/i);
    });

    it('applies accepted metadata actions in AI order without touching rejected actions', () => {
        const tabs = [
            tab('users', 'Users', 'CREATE TABLE users (id INT);'),
            tab('orders', 'Orders', 'CREATE TABLE orders (id INT);'),
        ];
        const review = createAiTabDiffReview({
            tabs,
            preferredTabId: 'users',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [
                    { type: 'rename', tabId: 'users', title: 'People' },
                    { type: 'move', tabId: 'users', afterTabId: 'orders' },
                    { type: 'setInactive', tabId: 'orders', isInactive: true },
                ],
            },
        });

        const actions = review.getTabActions(new Set(), new Set());
        const accepted = new Set(actions.slice(0, 2).map((action) => action.id));
        const nextTabs = review.applySelectedChanges(accepted);

        expect(nextTabs.map((item) => item.id)).toEqual(['orders', 'users']);
        expect(nextTabs.find((item) => item.id === 'users')).toMatchObject({ title: 'People' });
        expect(nextTabs.find((item) => item.id === 'orders')).toMatchObject({ isInactive: false });
    });

    it('does not apply a structural action when its created-tab dependency was not selected', () => {
        const tabs = [
            tab('notes', 'Notes', '-- keep first'),
            tab('schema', 'Schema', 'CREATE TABLE users (id INT);'),
        ];
        const review = createAiTabDiffReview({
            tabs,
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [
                    { type: 'create', title: 'Generated', afterTabId: 'schema', sql: 'CREATE TABLE generated (id INT);', isInactive: false },
                    { type: 'move', tabId: 'notes', afterTabTitle: 'Generated' },
                ],
            },
        });
        const createAction = review.getTabActions(new Set(), new Set()).find((action) => action.type === 'create');
        const moveAction = review.getTabActions(new Set(), new Set()).find((action) => action.type === 'move');

        expect(moveAction.canAccept).toBe(false);
        expect(review.getDependentBlockIds(createAction.id)).toEqual([moveAction.id]);
        expect(review.applySelectedChanges(new Set([moveAction.id]))).toEqual(tabs);
        expect(review.getTabActions(new Set([createAction.id]), new Set()).find((action) => action.type === 'move')?.canAccept).toBe(true);
    });

    it('rejects later actions that target a tab deleted earlier in the same response', () => {
        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [
                    { type: 'delete', tabId: 'schema' },
                    { type: 'rename', tabId: 'schema', title: 'Deleted schema' },
                ],
            },
        });

        expect(review.mode).toBe('invalid');
        expect(review.reviewError).toMatch(/unknown target tab/i);
        expect(review.getAllBlocks()).toEqual([]);
    });

    it('replaces the final tab without leaving an accidental blank tab behind', () => {
        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [
                    { type: 'delete', tabId: 'schema' },
                    { type: 'create', title: 'Replacement', sql: 'CREATE TABLE accounts (id INT);', isInactive: false },
                ],
            },
        });
        const [deleteAction, createAction] = review.getAllBlocks();

        expect(review.applySelectedChanges(new Set([deleteAction.id]))).toEqual([expect.objectContaining({ title: 'SQL 1', sql: '' })]);
        expect(review.applySelectedChanges(new Set([deleteAction.id, createAction.id]))).toEqual([
            expect.objectContaining({ title: 'Replacement', sql: 'CREATE TABLE accounts (id INT);' }),
        ]);
    });

    it('moves complete INSERT statements to a new tab without requiring a giant AI diff', () => {
        const sourceSql = [
            'CREATE TABLE users (id INT);',
            '',
            "INSERT INTO users (id) VALUES (1);",
            '',
            'CREATE TABLE orders (id INT);',
            '',
            "INSERT INTO orders (id) VALUES ('semi;inside');",
        ].join('\n');
        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', sourceSql)],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [{ type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'INSERT', title: 'Sample Data', afterTabId: 'schema', isInactive: false }],
            },
        });

        const action = review.getTabActions(new Set(), new Set())[0];
        expect(action).toMatchObject({
            type: 'moveStatementsToNewTab',
            label: 'Move INSERT statements from "Schema" to "Sample Data"',
            statementCount: 2,
            sql: "INSERT INTO users (id) VALUES (1);\n\nINSERT INTO orders (id) VALUES ('semi;inside');",
        });

        expect(review.applySelectedChanges(new Set())).toEqual([tab('schema', 'Schema', sourceSql)]);

        const nextTabs = review.applySelectedChanges(new Set([action.id]));
        expect(nextTabs).toHaveLength(2);
        expect(nextTabs[0]).toMatchObject({ id: 'schema', sql: 'CREATE TABLE users (id INT);\n\nCREATE TABLE orders (id INT);' });
        expect(nextTabs[1]).toMatchObject({ title: 'Sample Data', sql: action.sql, isInactive: false });
        expect(review.getDisplayData('schema', new Set([action.id]), new Set())).toEqual({
            code: 'CREATE TABLE users (id INT);\n\nCREATE TABLE orders (id INT);',
            visibleBlocks: [],
        });
        expect(review.getDisplayData(action.createdTabId, new Set([action.id]), new Set())).toEqual({
            code: action.sql,
            visibleBlocks: [],
        });
    });

    it('moves statements after a requested target tab and can create the new tab inactive', () => {
        const sourceSql = [
            'CREATE TABLE users (id INT);',
            "UPDATE users SET id = 2 WHERE id = 1;",
            'DELETE FROM users WHERE id = 3;',
            'CREATE INDEX idx_users_id ON users (id);',
        ].join('\n');
        const tabs = [
            tab('schema', 'Schema', sourceSql),
            tab('notes', 'Notes', '-- keep this tab'),
        ];
        const review = createAiTabDiffReview({
            tabs,
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [{ type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'DML', title: 'Data Changes', afterTabId: 'notes', isInactive: true }],
            },
        });

        const action = review.getTabActions(new Set(), new Set())[0];
        expect(action).toMatchObject({
            statementType: 'DML',
            statementCount: 2,
            sql: "UPDATE users SET id = 2 WHERE id = 1;\n\nDELETE FROM users WHERE id = 3;",
        });

        const nextTabs = review.applySelectedChanges(new Set([action.id]));
        expect(nextTabs.map((item) => item.id)).toEqual(['schema', 'notes', expect.stringMatching(/^ai_tab_/)]);
        expect(nextTabs[0].sql).toBe('CREATE TABLE users (id INT);\nCREATE INDEX idx_users_id ON users (id);');
        expect(nextTabs[2]).toMatchObject({ title: 'Data Changes', sql: action.sql, isInactive: true });
    });

    it('resolves unique tab titles when a model slips and returns names instead of ids', () => {
        const tabs = [
            tab('schema-1', 'Schema', 'CREATE TABLE users (id INT);\nINSERT INTO users (id) VALUES (1);'),
            tab('notes-1', 'Notes', '-- notes'),
        ];
        const review = createAiTabDiffReview({
            tabs,
            preferredTabId: 'schema-1',
            suggestedSql: '',
            tabChanges: {
                updates: [
                    {
                        tabTitle: 'schema',
                        diffs: [{ search: 'CREATE TABLE users (id INT);', replace: 'CREATE TABLE users (id INT, email TEXT);' }],
                    },
                ],
                actions: [
                    { type: 'rename', tabTitle: 'Notes', title: 'Reference Notes' },
                    { type: 'moveStatementsToNewTab', sourceTabTitle: 'Schema', statementType: 'INSERT', title: 'Seed Data', afterTabTitle: 'Reference Notes', isInactive: false },
                ],
            },
        });

        expect(review.mode).toBe('tabs');
        const actions = review.getTabActions(new Set(), new Set());
        expect(actions.map((action) => action.label)).toEqual(['Rename "Notes" to "Reference Notes"', 'Move INSERT statements from "Schema" to "Seed Data"']);

        const accepted = new Set(review.getAllBlocks().map((block) => block.id));
        const nextTabs = review.applySelectedChanges(accepted);

        expect(nextTabs.map((item) => item.title)).toEqual(['Schema', 'Reference Notes', 'Seed Data']);
        expect(nextTabs[0].sql).toBe('CREATE TABLE users (id INT, email TEXT);');
        expect(nextTabs[2].sql).toBe('INSERT INTO users (id) VALUES (1);');
    });

    it('treats an unknown XML id as a unique tab title fallback', () => {
        const parsed = parseResponse(`
<tab_changes>
<update_tab id="Compliments"><diff><search>CREATE TABLE compliments (id INT);</search><replace>CREATE TABLE compliments (id INT, body TEXT);</replace></diff></update_tab>
<move_statements source="Compliments" statement="INSERT" title="Compliment Seed" after="Compliments" inactive="false" />
</tab_changes>
Updated Compliments.
`);
        const review = createAiTabDiffReview({
            tabs: [
                tab('tab-a1', 'Compliments', 'CREATE TABLE compliments (id INT);\nINSERT INTO compliments (id) VALUES (1);'),
                tab('tab-b1', 'Other', 'CREATE TABLE other (id INT);'),
            ],
            preferredTabId: 'tab-a1',
            suggestedSql: '',
            tabChanges: parsed.tabChanges,
        });

        expect(review.mode).toBe('tabs');
        const accepted = new Set(review.getAllBlocks().map((block) => block.id));
        const nextTabs = review.applySelectedChanges(accepted);

        expect(nextTabs.map((item) => item.title)).toEqual(['Compliments', 'Compliment Seed', 'Other']);
        expect(nextTabs[0].sql).toBe('CREATE TABLE compliments (id INT, body TEXT);');
        expect(nextTabs[1].sql).toBe('INSERT INTO compliments (id) VALUES (1);');
    });

    it('rejects title-based references when tab titles are duplicated', () => {
        const review = createAiTabDiffReview({
            tabs: [
                tab('schema-1', 'Schema', 'CREATE TABLE users (id INT);'),
                tab('schema-2', 'Schema', 'CREATE TABLE orders (id INT);'),
            ],
            preferredTabId: 'schema-1',
            suggestedSql: '',
            tabChanges: {
                updates: [
                    {
                        tabTitle: 'Schema',
                        diffs: [{ search: 'CREATE TABLE users (id INT);', replace: 'CREATE TABLE users (id INT, email TEXT);' }],
                    },
                ],
                actions: [],
            },
        });

        expect(review.mode).toBe('invalid');
        expect(review.reviewError).toMatch(/duplicated update tab title/i);
    });

    it('marks malformed tab XML as an invalid review instead of treating it as chat text', () => {
        const parsed = parseResponse('<tab_changes><create_tab title="Broken"><sql>CREATE TABLE broken (id INT);');
        expect(parsed).toMatchObject({
            hasTabChanges: true,
            hasDiffs: false,
            explanation: 'The AI response was incomplete, so this request was not applied. Please retry with a smaller, tab-specific request.',
        });

        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: parsed.tabChanges,
        });

        expect(review.mode).toBe('invalid');
        expect(review.reviewError).toMatch(/truncated/i);
    });

    it('rejects an incomplete nested tab operation even when the outer response closes', () => {
        const parsed = parseResponse('<tab_changes><update_tab id="schema"><diff><search>CREATE TABLE users (id INT);</search><replace>CREATE TABLE users (id INT, email TEXT);</tab_changes>');

        expect(parsed).toMatchObject({
            hasTabChanges: true,
            hasDiffs: false,
            explanation: 'The AI response was incomplete, so this request was not applied. Please retry with a smaller, tab-specific request.',
            tabChanges: {
                updates: [],
                actions: [expect.objectContaining({ type: 'invalid', reason: expect.stringMatching(/update_tab/i) })],
            },
        });
    });

    it('rejects an unclosed inline tab action instead of silently applying neighboring operations', () => {
        const parsed = parseResponse(`
<tab_changes>
<move_tab id="users">
<create_tab title="Invoices"><sql>CREATE TABLE invoices (id INT);</sql></create_tab>
</tab_changes>`);

        expect(parsed).toMatchObject({
            hasTabChanges: true,
            tabChanges: {
                updates: [],
                actions: [expect.objectContaining({ type: 'invalid', reason: expect.stringMatching(/move_tab/i) })],
            },
        });
    });

    it('accepts complete SQL diffs that include comparison operators', () => {
        const parsed = parseResponse('<tab_changes><update_tab id="schema"><diff><search>CHECK (score < 10)</search><replace>CHECK (score < 20)</replace></diff></update_tab></tab_changes>');

        expect(parsed).toMatchObject({
            hasTabChanges: true,
            tabChanges: {
                updates: [{ tabId: 'schema', diffs: [{ search: 'CHECK (score < 10)', replace: 'CHECK (score < 20)' }] }],
                actions: [],
            },
        });
    });

    it('fails the entire response when one tab operation is incomplete', () => {
        const parsed = parseResponse(`
<tab_changes>
<update_tab id="schema"><diff><search>CREATE TABLE users (id INT);</search><replace>CREATE TABLE users (id INT, email TEXT);</replace></diff></update_tab>
<update_tab id="notes"></update_tab>
</tab_changes>`);

        expect(parsed).toMatchObject({
            hasTabChanges: true,
            tabChanges: {
                updates: [],
                actions: [expect.objectContaining({ type: 'invalid', reason: expect.stringMatching(/complete diff/i) })],
            },
        });
    });

    it('rejects move-statements actions when the source tab has no matching statements', () => {
        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [{ type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'INSERT', title: 'Sample Data', afterTabId: 'schema', isInactive: false }],
            },
        });

        expect(review.mode).toBe('invalid');
        expect(review.reviewError).toMatch(/none were found/i);
        expect(review.applySelectedChanges(new Set())).toEqual([tab('schema', 'Schema', 'CREATE TABLE users (id INT);')]);
    });

    it('rejects duplicate and overlapping statement move actions from the same source tab', () => {
        const review = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);\nINSERT INTO users (id) VALUES (1);')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [
                    { type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'INSERT', title: 'Sample Data', afterTabId: 'schema', isInactive: false },
                    { type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'INSERT INTO', title: 'Seed Data', afterTabId: 'schema', isInactive: false },
                ],
            },
        });

        expect(review.mode).toBe('invalid');
        expect(review.reviewError).toMatch(/overlapping statement moves/i);

        const overlappingReview = createAiTabDiffReview({
            tabs: [tab('schema', 'Schema', 'CREATE TABLE users (id INT);\nINSERT INTO users (id) VALUES (1);\nUPDATE users SET id = 2 WHERE id = 1;')],
            preferredTabId: 'schema',
            suggestedSql: '',
            tabChanges: {
                updates: [],
                actions: [
                    { type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'INSERT', title: 'Seed Data', afterTabId: 'schema', isInactive: false },
                    { type: 'moveStatementsToNewTab', sourceTabId: 'schema', statementType: 'DML', title: 'Data Changes', afterTabId: 'schema', isInactive: false },
                ],
            },
        });

        expect(overlappingReview.mode).toBe('invalid');
        expect(overlappingReview.reviewError).toMatch(/overlapping statement moves/i);
    });
});
