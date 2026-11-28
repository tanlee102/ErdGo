/** Verifies request preflight limits and rejection messages before AI transport. */
import { describe, expect, it } from 'vitest';
import { buildAiRepairInstruction, preflightAiResult } from '@/features/editor/lib/aiPreflight';

const tabWorkspace = {
    version: 1,
    activeTabId: 'schema',
    tabs: [
        {
            id: 'schema',
            title: 'Schema',
            order: 0,
            isInactive: false,
            sql: 'CREATE TABLE users (id INT, email TEXT);',
        },
    ],
};

function tabResult(tabId = 'schema', replace = 'CREATE TABLE users (id INT, email TEXT, name TEXT);') {
    return {
        isConversational: false,
        suggestedCode: tabWorkspace.tabs[0].sql,
        tabChanges: {
            updates: [
                {
                    tabId,
                    diffs: [
                        {
                            search: tabWorkspace.tabs[0].sql,
                            replace,
                        },
                    ],
                },
            ],
            actions: [],
        },
    };
}

describe('AI response preflight', () => {
    it('accepts a safe tab-local candidate and exposes its preview workspace', () => {
        const result = preflightAiResult({
            result: tabResult(),
            tabWorkspace,
            sqlInput: tabWorkspace.tabs[0].sql,
        });

        expect(result.ok).toBe(true);
        expect(result.candidateTabs).toEqual([expect.objectContaining({ id: 'schema', sql: 'CREATE TABLE users (id INT, email TEXT, name TEXT);' })]);
    });

    it('blocks unknown tab IDs and document-wide diffs before review is opened', () => {
        const unknownTab = preflightAiResult({
            result: tabResult('missing'),
            tabWorkspace,
            sqlInput: tabWorkspace.tabs[0].sql,
        });
        const documentDiff = preflightAiResult({
            result: {
                isConversational: false,
                suggestedCode: 'CREATE TABLE accounts (id INT);',
                tabChanges: null,
            },
            tabWorkspace,
            sqlInput: tabWorkspace.tabs[0].sql,
        });

        expect(unknownTab.ok).toBe(false);
        expect(unknownTab.reason).toMatch(/unknown.*tab/i);
        expect(documentDiff).toEqual(expect.objectContaining({ ok: false, reason: expect.stringMatching(/document-wide diff/i) }));
    });

    it('blocks a candidate that introduces a new SQL parse error', () => {
        const result = preflightAiResult({
            result: tabResult('schema', 'CREATE TABLE users ('),
            tabWorkspace,
            sqlInput: tabWorkspace.tabs[0].sql,
        });

        expect(result.ok).toBe(false);
        expect(result.reason).toMatch(/introduces a new parse error/i);
    });

    it.each([true, false])('keeps the complete repair field within both server limits, tab mode: %s', hasTabWorkspace => {
        const instruction = buildAiRepairInstruction('Very long diagnostic: '.repeat(100), { hasTabWorkspace });
        expect(instruction.length).toBeLessThanOrEqual(700);
        expect(instruction).toContain('Very long diagnostic:');
        expect(instruction).toContain(hasTabWorkspace ? 'closed <tab_changes>' : 'closed <diffs>');
        expect(instruction).not.toContain(hasTabWorkspace ? '<diffs>' : '<tab_changes>');
    });

    it('leaves conversational answers alone and creates a scoped repair prompt for unsafe edits', () => {
        expect(preflightAiResult({ result: { isConversational: true }, tabWorkspace, sqlInput: tabWorkspace.tabs[0].sql })).toMatchObject({ ok: true, review: null });

        const instruction = buildAiRepairInstruction('Unknown target tab "missing".');
        expect(instruction).toContain('[AUTOMATIC VALIDATION FAILED]');
        expect(instruction).toContain('Unknown target tab "missing".');
        expect(instruction).toContain('complete, closed <tab_changes> block');
    });

    it('refuses edits without an active tab instead of recreating a tab from inactive workspace state', () => {
        const result = preflightAiResult({
            result: {
                isConversational: false,
                suggestedCode: '',
                tabChanges: {
                    updates: [],
                    actions: [{ type: 'create', title: 'Schema', sql: 'CREATE TABLE users (id INT);', isInactive: false }],
                },
            },
            tabWorkspace: { version: 1, activeTabId: null, tabs: [] },
            sqlInput: '-- Erd Go: all SQL tabs are inactive. Activate a tab to include its SQL.',
        });

        expect(result).toEqual(expect.objectContaining({ ok: false, repairable: false, reason: expect.stringMatching(/all sql tabs are inactive/i) }));
    });
});
