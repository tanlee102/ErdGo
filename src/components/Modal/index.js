/** Shared modal with focus containment and feature-owned close confirmation. */
import React from 'react';
import { useId, useRef } from 'react';
import useModalFocus from './useModalFocus';

import './index.css';

const Modal = ({ displayModal, setDisplayModal, title, body, footer, displayfooter, className = '', onRequestClose }) => {
    const dialogRef = useRef(null);
    const backdropPressRef = useRef(null);
    const titleId = useId();
    const requestClose = () => onRequestClose ? onRequestClose() : setDisplayModal(false);
    useModalFocus(dialogRef, displayModal, requestClose);

    return (
        <div
            className={`modal ${className}`.trim()}
            style={{ display: displayModal ? 'block' : 'none' }}
            onPointerDownCapture={(event) => {
                backdropPressRef.current = event.target === event.currentTarget && event.button === 0 && event.isPrimary !== false
                    ? { pointerId: event.pointerId, released: false } : null;
            }}
            onPointerUpCapture={(event) => {
                const press = backdropPressRef.current;
                if (press && press.pointerId === event.pointerId) {
                    press.released = event.target === event.currentTarget;
                }
            }}
            onPointerCancelCapture={() => { backdropPressRef.current = null; }}
            onClick={(event) => {
                const press = backdropPressRef.current;
                backdropPressRef.current = null;
                // A selection drag can click the common ancestor when released outside.
                if (event.target === event.currentTarget && press?.released) requestClose();
            }}
        >
            <div ref={dialogRef} className="modal-content" role={displayModal ? 'dialog' : undefined} aria-modal={displayModal ? true : undefined} aria-labelledby={titleId} tabIndex={-1}>
                <div className="modal-header">
                    <div id={titleId}>{title}</div>
                    <button type="button" className="close-modal" aria-label={`Close ${title}`} onClick={requestClose}>
                        &times;
                    </button>
                </div>
                <div className="modal-body">{body}</div>
                {displayfooter ? <div className="modal-footer">{footer}</div> : ''}
            </div>
        </div>
    );
};

export default Modal;
