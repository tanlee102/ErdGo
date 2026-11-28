/** Tiny click-only loader: a failed optional download never replaces the workspace. */
import { useEffect, useState } from 'react';
import Modal from '@/components/Modal';

export default function SqlExportLoader(props) {
    const [Dialog, setDialog] = useState(null), [failed, setFailed] = useState(false);
    useEffect(() => {
        let alive = true;
        import('./index.jsx').then(module => { if (alive) setDialog(() => module.default); }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, []);
    if (Dialog) return <Dialog {...props} />;
    return <Modal displayModal className="sql-export-loading" onRequestClose={props.onClose} title="Export SQL files" body={<p role={failed ? 'alert' : 'status'}>{failed ? 'Export could not be loaded. Close this dialog and try again. Your workspace has not changed.' : 'Loading export…'}</p>} />;
}
