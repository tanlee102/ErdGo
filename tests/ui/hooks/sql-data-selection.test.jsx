// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useSqlDataSelection from '@/features/editor/hooks/useSqlDataSelection';
import { applySqlDataTableName, getSqlDataTableName } from '@/features/editor/lib/sqlDataSelection';

const saved = tableName => ({ dataView: { version: 1, tableName } });
describe('saved Data table selection', () => {
    it.each([undefined, null, [], {}, { dataView: 'users' }, { dataView: { version: 2, tableName: 'users' } }, saved(''), saved(12), saved('x'.repeat(1025)), Object.create(saved('users'))])('ignores malformed or legacy selection %j without rewriting it', context => {
        expect(getSqlDataTableName(context)).toBe(null);
    });
    it.each(['products', 'types', 'log', '__proto__', ' Sales .Orders '])('retains the exact table name %s and writes before Save', tableName => {
        const contextRef = { current: { workspaceView: 'data' } };
        const onContextChange = vi.fn();
        const props = { documentKey: 'file-a', loadVersion: 1, isLoading: false, savedContext: saved('users'), contextRef, onContextChange };
        const { result, rerender } = renderHook(options => useSqlDataSelection(options), { initialProps: props });
        expect(result.current[0]).toBe('users');
        expect(contextRef.current).toEqual({ workspaceView: 'data' });
        act(() => result.current[1](tableName));
        expect(contextRef.current).toEqual({ workspaceView: 'data', ...saved(tableName) });
        expect(onContextChange).toHaveBeenCalledOnce();
        rerender({ ...props, savedContext: saved('old-snapshot') });
        expect(result.current[0]).toBe(tableName);
        act(() => result.current[1](tableName));
        expect(onContextChange).toHaveBeenCalledOnce();
    });
    it.each(['unmount', 'loading', 'document'])('revokes captured selection after %s replacement', kind => {
        const props = { documentKey: 'a', loadVersion: 1, isLoading: false, savedContext: saved('users'), contextRef: { current: saved('users') }, onContextChange: vi.fn() };
        const { result, rerender, unmount } = renderHook(options => useSqlDataSelection(options), { initialProps: props });
        const oldSelect = result.current[1];
        if (kind === 'unmount') unmount();
        else if (kind === 'loading') { rerender({ ...props, isLoading: true }); rerender(props); }
        else { rerender({ ...props, documentKey: 'b' }); rerender(props); }
        act(() => oldSelect('products'));
        expect(props.contextRef.current).toEqual(saved('users'));
        expect(props.onContextChange).not.toHaveBeenCalled();
    });
    it('waits for loading, resets New documents and rejects invalid writes', () => {
        const props = { documentKey: 'a', loadVersion: 0, isLoading: true, savedContext: saved('users'), contextRef: { current: {} } };
        const { result, rerender } = renderHook(options => useSqlDataSelection(options), { initialProps: props });
        act(() => result.current[1]('products'));
        expect(props.contextRef.current).toEqual({});
        rerender({ ...props, isLoading: false, loadVersion: 1 });
        expect(result.current[0]).toBe('users');
        rerender({ ...props, documentKey: 'new-entry', isLoading: false, loadVersion: 2, savedContext: null });
        expect(result.current[0]).toBe(null);
        expect(applySqlDataTableName(null, 'products')).toBe(false);
        expect(applySqlDataTableName({}, '')).toBe(false);
    });
});
