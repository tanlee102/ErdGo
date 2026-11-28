// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ErdTableActionOptions from '@/features/editor/components/ErdTableActionOptions';
import { createTableActionControls, createTableAppearanceNavigation } from '@/lib/erd-renderer/tableActionControls';

function setup({ jump = true } = {}) {
    const view = render(<ErdTableActionOptions />);
    const root = view.container.querySelector('.erd-table-actions');
    let target = { name: 'orders' }, active = true, starred = false, compact = false;
    const handlers = {
        onFocus: vi.fn(), onStar: vi.fn(() => { starred = !starred; }),
        onColumns: vi.fn(() => { compact = !compact; }), onJump: jump ? vi.fn() : null, close: vi.fn(),
    };
    const controls = createTableActionControls({ root, getTarget: () => target, isActive: () => active,
        isStarred: () => starred, isCompact: () => compact, t: value => value, ...handlers });
    const button = action => root.querySelector(`[data-table-action="${action}"]`);
    return { root, controls, handlers, button, setTarget: value => { target = value; }, revoke: () => { active = false; } };
}

describe('selected-table action controls', () => {
    it('does nothing for legacy picker markup without selected-table options', () => {
        expect(createTableActionControls({ root: null })).toBeNull();
    });

    it('shows raw table names safely and performs no mutations while synchronizing', () => {
        const state = setup();
        state.setTarget({ name: '<img src=x onerror=alert(1)>' }); state.controls.sync();
        expect(state.root.querySelector('[data-table-action-name]')).toHaveTextContent('<img src=x onerror=alert(1)>');
        expect(state.root.querySelector('img')).toBeNull();
        expect(state.button('jump')).toHaveTextContent('Go to SQL');
        for (const handler of Object.values(state.handlers)) expect(handler).not.toHaveBeenCalled();
    });

    it('keeps every action disabled without a table or after renderer revocation', () => {
        const state = setup(); state.setTarget(null); state.controls.sync();
        for (const action of ['focus', 'star', 'columns', 'jump']) expect(state.button(action)).toBeDisabled();
        state.setTarget({ name: 'orders' }); state.controls.sync();
        expect(state.button('focus')).toBeEnabled();
        state.revoke(); state.controls.sync();
        for (const action of ['focus', 'star', 'columns', 'jump']) expect(state.button(action)).toBeDisabled();
    });

    it('toggles stars and the existing compact mode without closing the appearance controls', () => {
        const state = setup(); state.controls.sync();
        fireEvent.click(state.button('star').querySelector('svg'));
        expect(state.button('star')).toHaveAttribute('aria-pressed', 'true');
        expect(state.button('star')).toHaveTextContent('Unstar table');
        fireEvent.click(state.button('star'));
        expect(state.button('star')).toHaveAttribute('aria-pressed', 'false');
        fireEvent.click(state.button('columns'));
        expect(state.button('columns')).toHaveTextContent('All columns');
        fireEvent.click(state.button('columns'));
        expect(state.button('columns')).toHaveTextContent('Keys only');
        expect(state.handlers.onColumns).toHaveBeenCalledTimes(2);
        expect(state.handlers.close).not.toHaveBeenCalled();
    });

    it('keeps the selected target for Focus even if closing the dialog clears its target', () => {
        const state = setup(); state.controls.sync();
        state.handlers.close.mockImplementation(() => state.setTarget(null));
        fireEvent.click(state.button('focus'));
        expect(state.handlers.close).toHaveBeenCalledWith(true);
        expect(state.handlers.onFocus).toHaveBeenCalledWith({ name: 'orders' });
    });

    it('uses the current table and leaves source editor focus to its navigation callback', () => {
        const state = setup(); state.controls.sync();
        expect(state.button('jump')).toHaveTextContent('Go to SQL');
        state.setTarget({ name: 'customers' }); state.controls.sync();
        fireEvent.click(state.button('jump').querySelector('svg'));
        expect(state.handlers.close).toHaveBeenCalledWith(false);
        expect(state.handlers.onJump).toHaveBeenCalledWith({ name: 'customers' });
    });

    it('hides unavailable navigation and focuses the first action on keyboard opening', () => {
        const state = setup({ jump: false }); state.controls.sync(); state.controls.focus();
        expect(state.button('jump')).not.toBeVisible();
        expect(state.button('focus')).toHaveFocus();
    });

    it('rejects stale clicks and releases only its own listener on disposal', () => {
        const state = setup(); state.controls.sync(); state.revoke();
        fireEvent.click(state.button('star'));
        expect(state.handlers.onStar).not.toHaveBeenCalled();
        const nextHandler = vi.fn(); state.root.addEventListener('click', nextHandler);
        state.controls.dispose(); fireEvent.click(state.button('focus'));
        expect(state.handlers.onFocus).not.toHaveBeenCalled(); expect(nextHandler).toHaveBeenCalledOnce();
    });
});

describe('table appearance navigation', () => {
    function setupNavigation() {
        const { container } = render(<><ErdTableActionOptions /><div id="color-dot-row" /><div className="color-text-section" /><div id="color-hex-row" /><div className="erd-table-actions-footer" /></>);
        let toolbar = true, active = true;
        const onChange = vi.fn();
        const navigation = createTableAppearanceNavigation({ root: container, isToolbar: () => toolbar, isActive: () => active, t: value => value, onChange });
        const click = view => fireEvent.click(container.querySelector(`[data-table-appearance-view="${view}"]`));
        const visibleGroups = () => ['.erd-table-actions', '.erd-table-appearance-choices', '.erd-table-appearance-back', '#color-dot-row', '.color-text-section', '#color-hex-row', '.erd-table-actions-footer'].filter(selector => !container.querySelector(selector).hidden);
        return { container, navigation, onChange, click, visibleGroups, header: () => { toolbar = false; }, revoke: () => { active = false; } };
    }

    it('shows a compact main view and navigates to color, text and back without document state', () => {
        const state = setupNavigation(); state.navigation.reset();
        expect(state.visibleGroups()).toEqual(['.erd-table-actions', '.erd-table-appearance-choices', '.erd-table-actions-footer']);
        expect(state.onChange).not.toHaveBeenCalled();
        state.click('fill');
        expect(state.visibleGroups()).toEqual(['.erd-table-appearance-back', '#color-dot-row', '#color-hex-row']);
        expect(state.container.querySelector('[data-table-appearance-title]')).toHaveTextContent('Table color');
        state.click('main'); state.click('text');
        expect(state.visibleGroups()).toEqual(['.erd-table-appearance-back', '.color-text-section']);
        expect(state.container.querySelector('[data-table-appearance-title]')).toHaveTextContent('Header text');
        state.click('main');
        expect(state.container.dataset.appearanceView).toBe('main');
        expect(state.onChange.mock.calls.map(call => call[0])).toEqual(['fill', 'main', 'text', 'main']);
    });

    it('restores all original color fields for the header paint entry and hides table actions', () => {
        const state = setupNavigation(); state.navigation.reset(); state.click('text');
        state.header(); state.navigation.reset();
        expect(state.visibleGroups()).toEqual(['#color-dot-row', '.color-text-section', '#color-hex-row']);
        expect(state.container.dataset.appearanceView).toBe('appearance');
        state.onChange.mockClear(); state.click('fill');
        expect(state.onChange).not.toHaveBeenCalled();
    });

    it('ignores revoked gestures and removes its listener on disposal', () => {
        const state = setupNavigation(); state.navigation.reset(); state.revoke(); state.click('fill');
        expect(state.container.dataset.appearanceView).toBe('main');
        state.navigation.dispose(); state.click('text');
        expect(state.onChange).not.toHaveBeenCalled();
        expect(createTableAppearanceNavigation({ root: document.createElement('div') })).toBeNull();
    });
});
