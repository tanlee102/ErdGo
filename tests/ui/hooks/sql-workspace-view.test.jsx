// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useSqlWorkspaceView from '@/features/editor/hooks/useSqlWorkspaceView';
import { applySqlWorkspaceView, getSqlWorkspaceView } from '@/features/editor/lib/sqlWorkspaceView';

describe('saved SQL workspace view', () => {
    it.each([undefined, null, [], {}, { workspaceView: 'other' }, { workspaceView: ['data'] }, Object.create({ workspaceView: 'query' })])('defaults missing or malformed %j context to ERD without changing it', context => {
        expect(getSqlWorkspaceView(context)).toBe('erd');
    });
    it.each(['erd', 'data', 'query'])('hydrates %s once and writes a later selection before Save', view => {
        const contextRef = { current: { workspaceView: view, sqlTabs: { version: 2 } } };
        const onContextChange = vi.fn();
        const props = { documentKey: 'a', loadVersion: 1, isLoading: false, contextRef, savedContext: { workspaceView: view }, onContextChange };
        const { result, rerender } = renderHook(options => useSqlWorkspaceView(options), { initialProps: props });
        expect(result.current[0]).toBe(view); expect(onContextChange).not.toHaveBeenCalled();
        act(() => result.current[1]('query'));
        expect(contextRef.current).toEqual({ workspaceView: 'query', sqlTabs: { version: 2 } });
        rerender({ ...props, savedContext: { workspaceView: 'data' } });
        expect(result.current[0]).toBe('query');
        act(() => result.current[1]('invalid'));
        expect(result.current[0]).toBe('query');
    });
    it('waits for hydration and resets for a new file/load without copying the preceding selection', () => {
        const props = { documentKey: 'a', loadVersion: 0, isLoading: true, contextRef: { current: {} }, savedContext: null, onContextChange: vi.fn() };
        const { result, rerender } = renderHook(options => useSqlWorkspaceView(options), { initialProps: props });
        act(() => result.current[1]('data')); expect(props.contextRef.current).toEqual({});
        props.contextRef.current = { workspaceView: 'query' };
        rerender({ ...props, isLoading: false, loadVersion: 1, savedContext: { workspaceView: 'query' } });
        expect(result.current[0]).toBe('query');
        props.contextRef.current = {};
        rerender({ ...props, documentKey: 'new-entry-1', isLoading: false, loadVersion: 2 });
        expect(result.current[0]).toBe('erd');
        act(() => result.current[1]('data')); expect(result.current[0]).toBe('data');
        props.contextRef.current = {};
        rerender({ ...props, documentKey: 'new-entry-2', isLoading: false, loadVersion: 3 });
        expect(result.current[0]).toBe('erd');
    });
    it('does not rewrite legacy contexts merely by loading and validates writes', () => {
        const contextRef = { current: { zoom: 1 } };
        const props = { documentKey: 'a', loadVersion: 1, isLoading: false, contextRef, savedContext: null };
        renderHook(() => useSqlWorkspaceView(props));
        expect(contextRef.current).toEqual({ zoom: 1 });
        expect(applySqlWorkspaceView(null, 'data')).toBe(false);
        expect(applySqlWorkspaceView({}, '__proto__')).toBe(false);
    });
    it.each(['unmount', 'loading round trip', 'document round trip'])('permanently revokes captured selection callbacks after %s', kind => {
        const contextRef = { current: { workspaceView: 'erd' } };
        const onContextChange = vi.fn();
        const props = { documentKey: 'a', loadVersion: 1, isLoading: false, contextRef, savedContext: contextRef.current, onContextChange };
        const { result, rerender, unmount } = renderHook(options => useSqlWorkspaceView(options), { initialProps: props });
        const oldSelect = result.current[1];
        if (kind === 'unmount') unmount();
        if (kind === 'loading round trip') { rerender({ ...props, isLoading: true }); rerender(props); }
        if (kind === 'document round trip') { rerender({ ...props, documentKey: 'b' }); rerender(props); }
        contextRef.current = { workspaceView: 'query' };
        act(() => oldSelect('data'));
        expect(contextRef.current).toEqual({ workspaceView: 'query' });
        expect(onContextChange).not.toHaveBeenCalled();
        if (kind !== 'unmount') {
            act(() => result.current[1]('data'));
            expect(contextRef.current.workspaceView).toBe('data');
        }
    });
});
