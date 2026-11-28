import { lazy, Suspense, useContext, useRef } from 'react';
import { Outlet } from 'react-router-dom';
import RootLayoutProvider, { RootLayoutContext } from '@/contexts/RootLayoutContext';
import { ConfirmProvider } from '@/components/ConfirmDialog';
import { NavigationGuardProvider } from '@/components/NavigationGuard';
import { NotificationProvider } from '@/components/Notifications';
import LocalFileDialog from '@/features/files/components/LocalFileDialog';
import Modal from '@/components/Modal';

const AddTable = lazy(() => import('@/components/AddTable').then(module => ({ default: module.AddTable })));

function EditorOverlays() {
    const { displayModalAddTable, setDisplayModalAddTable } = useContext(RootLayoutContext);
    const closeAddTableRef = useRef(null);

    return (
        <>
            {displayModalAddTable && (
                <Modal className="table-form-modal" title="Add Table" displayModal={displayModalAddTable} setDisplayModal={setDisplayModalAddTable} onRequestClose={() => closeAddTableRef.current ? closeAddTableRef.current() : setDisplayModalAddTable(false)} body={<Suspense fallback={<p role="status">Loading table editor…</p>}><AddTable closeRequestRef={closeAddTableRef} /></Suspense>} />
            )}
            <LocalFileDialog />
        </>
    );
}

export default function EditorWorkspace() {
    return (
        <NotificationProvider>
            <ConfirmProvider>
                <NavigationGuardProvider>
                    <RootLayoutProvider>
                        <Outlet />
                        <EditorOverlays />
                    </RootLayoutProvider>
                </NavigationGuardProvider>
            </ConfirmProvider>
        </NotificationProvider>
    );
}
