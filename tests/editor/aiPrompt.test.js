/** Provider projections must save context without changing exact-match edit inputs. */
import { describe, expect, it } from 'vitest';
import { formatSqlAiWorkspace, getSqlEditSystemInstruction, systemInstruction } from '@/features/editor/lib/aiPrompt';

describe('lossless AI prompt projection', () => {
    it('preserves order, identities, inactive status and exact multilingual SQL text', () => {
        const workspace = { version: 1, activeTabId: 'b', tabs: [
            { id: 'a', title: 'Schema & "names"', order: 0, isInactive: false, sql: '\ufeff-- hint\r\nCREATE TABLE "日本語" (name TEXT DEFAULT \'  hi  \');\n' },
            { id: 'b', title: '草稿', order: 1, isInactive: true, sql: '-- private draft\t' },
        ] };
        const original = JSON.stringify(workspace);
        const projected = JSON.parse(formatSqlAiWorkspace(workspace));
        expect(projected.activeTabId).toBe('b');
        expect(projected.tabs.map((tab, order) => ({ ...tab, order, isInactive: Boolean(tab.isInactive) }))).toEqual(workspace.tabs);
        expect(JSON.stringify(workspace)).toBe(original);
        expect(projected.tabs[0]).not.toHaveProperty('order');
        expect(projected.tabs[0]).not.toHaveProperty('isInactive');
    });

    it('retains complete mode-specific grammar while reducing instruction context', () => {
        const tabs = getSqlEditSystemInstruction(true), document = getSqlEditSystemInstruction(false);
        for (const tag of ['update_tab', 'create_tab', 'rename_tab', 'move_tab', 'set_inactive', 'delete_tab', 'move_statements']) expect(tabs).toContain(`<${tag}`);
        expect(tabs).not.toContain('<diffs>');
        expect(document).toContain('<search>END</search>');
        expect(document).not.toContain('<tab_changes>');
        expect(document.length).toBeLessThan(systemInstruction.length / 2);
        expect(tabs.length).toBeLessThan(systemInstruction.length);
    });
});
