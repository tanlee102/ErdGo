/** Bind selected-table shortcuts to the same operations used by canvas headers. */
export function createTableActionControls({ root, getTarget, isActive, isStarred, isCompact, onFocus, onStar, onColumns, onJump, close, t }) {
    if (!root) return null;
    const buttons = new Map([...root.querySelectorAll('[data-table-action]')].map(button => [button.dataset.tableAction, button]));
    const name = root.querySelector('[data-table-action-name]');
    const label = (action, value) => { const span = buttons.get(action)?.querySelector('span'); if (span) span.textContent = value; };
    function sync(table = getTarget()) {
        if (name) { name.textContent = table?.name || ''; name.title = table?.name || ''; }
        for (const button of buttons.values()) button.disabled = !table || !isActive();
        const starred = !!table && isStarred(table);
        buttons.get('star')?.setAttribute('aria-pressed', String(starred));
        label('star', starred ? t('Unstar table') : t('Star table'));
        label('columns', table && isCompact(table) ? t('All columns') : t('Keys only'));
        label('jump', t('Go to SQL'));
        if (buttons.has('jump')) buttons.get('jump').hidden = typeof onJump !== 'function';
    }
    function click(event) {
        const button = event.target.closest?.('[data-table-action]');
        if (!button || !root.contains(button) || button.disabled || !isActive()) return;
        const table = getTarget();
        if (!table) return;
        const action = button.dataset.tableAction;
        if (action === 'focus') { close(true); onFocus(table); }
        else if (action === 'star') { onStar(table); sync(table); }
        else if (action === 'columns') { onColumns(table); sync(table); }
        // Code/sidebar navigation owns the next focus target.
        else if (action === 'jump' && typeof onJump === 'function') { close(false); onJump(table); }
    }
    root.addEventListener('click', click);
    return { sync, focus: () => buttons.get('focus')?.focus({ preventScroll: true }), dispose: () => root.removeEventListener('click', click) };
}

/** Small toolbar subviews reuse the original fields; header paint opens all original fields. */
export function createTableAppearanceNavigation({ root, isToolbar, isActive, t, onChange }) {
    if (!root?.querySelector('.erd-table-appearance-choices')) return null;
    const groups = {
        actions: root.querySelector('.erd-table-actions'), choices: root.querySelector('.erd-table-appearance-choices'),
        back: root.querySelector('.erd-table-appearance-back'), footer: root.querySelector('.erd-table-actions-footer'),
        fill: root.querySelector('#color-dot-row'), text: root.querySelector('.color-text-section'), hex: root.querySelector('#color-hex-row'),
    };
    function show(view = 'main', notify = true) {
        const toolbar = isToolbar(), main = toolbar && view === 'main';
        root.dataset.appearanceView = toolbar ? view : 'appearance';
        for (const key of ['actions', 'choices', 'footer']) if (groups[key]) groups[key].hidden = !main;
        if (groups.back) groups.back.hidden = !toolbar || main;
        if (groups.fill) groups.fill.hidden = toolbar && view !== 'fill';
        if (groups.hex) groups.hex.hidden = toolbar && view !== 'fill';
        if (groups.text) groups.text.hidden = toolbar && view !== 'text';
        const title = root.querySelector('[data-table-appearance-title]');
        if (title) title.textContent = view === 'text' ? t('Header text') : t('Table color');
        if (notify) onChange(view);
    }
    function click(event) {
        const button = event.target.closest?.('[data-table-appearance-view]');
        if (!button || !root.contains(button) || !isToolbar() || !isActive()) return;
        const view = button.dataset.tableAppearanceView;
        if (['main', 'fill', 'text'].includes(view)) show(view);
    }
    root.addEventListener('click', click);
    return { reset: () => show('main', false), dispose: () => root.removeEventListener('click', click) };
}
