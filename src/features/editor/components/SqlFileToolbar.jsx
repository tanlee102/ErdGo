/** File-scoped actions; an old confirmation can never clear a newer file. */
import { useLayoutEffect, useRef } from 'react';
import { FileCode2, Replace, WrapText } from 'lucide-react';
import { useConfirm } from '@/components/ConfirmDialog';
import FormatIcon from '@/icons/FormatIcon';
import ClearIcon from '@/icons/ClearIcon';

export default function SqlFileToolbar({ title, sql, disabled = false, onClear, onFindReplace, findDisabled = false, wordWrap = false, onWordWrapChange }) {
    const { confirm } = useConfirm();
    const live = useRef(false);
    const current = useRef({ sql, disabled, onClear });
    useLayoutEffect(() => { current.current = { sql, disabled, onClear }; }, [sql, disabled, onClear]);
    useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

    const clearFile = async () => {
        if (disabled || !sql?.trim()) return;
        const snapshot = sql;
        const confirmed = await confirm({
            title: 'Clear SQL file?',
            message: 'Only this file will be cleared. Other SQL files will stay unchanged.',
            confirmText: 'Clear file',
            tone: 'danger',
        });
        if (confirmed && live.current && !current.current.disabled && current.current.sql === snapshot) current.current.onClear('');
    };

    return <div className="sql-file-toolbar" role="toolbar" aria-label={'Editor actions'}>
        <span className="sql-file-toolbar-name" title={title}><FileCode2 size={13} aria-hidden="true" /><span>{title}</span></span>
        <div className="sql-file-toolbar-actions">
            <button type="button" title={'Find / Replace'} aria-label={'Find / Replace'} disabled={disabled || findDisabled} onClick={onFindReplace}><Replace size={15} /></button>
            <button type="button" title={'Word wrap'} aria-label={'Word wrap'} aria-pressed={wordWrap} disabled={disabled} onClick={() => onWordWrapChange?.(!wordWrap)}><WrapText size={15} /></button>
            <button type="button" className="sql-file-toolbar-edit-action" title={`${'Format SQL'} (Shift+Alt+F)`} aria-label={'Format SQL'} disabled={disabled || !sql?.trim()} onClick={() => { if (!disabled) window.formatSqlCode?.(); }}><FormatIcon /></button>
            <button type="button" className="sql-file-toolbar-edit-action" title={'Clear SQL editor'} aria-label={'Clear SQL editor'} disabled={disabled || !sql?.trim()} onClick={clearFile}><ClearIcon /></button>
        </div>
    </div>;
}
