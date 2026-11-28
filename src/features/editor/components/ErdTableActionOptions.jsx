/** The renderer owns the current table target; these controls never hold document state. */
import { ArrowLeft, ChevronRight, Code2, Eye, LocateFixed, Paintbrush, Star, Type } from 'lucide-react';
import './ErdTableActionOptions.css';

export default function ErdTableActionOptions() {
    return <><section className="erd-table-actions" aria-label="Selected table actions">
        <div className="erd-table-actions-heading"><strong>Table actions</strong><span data-table-action-name dir="auto" /></div>
        <div className="erd-table-actions-grid">
            <button type="button" data-table-action="focus"><LocateFixed size={15} aria-hidden="true" /><span>Focus table</span></button>
            <button type="button" data-table-action="star" aria-pressed="false"><Star size={15} aria-hidden="true" /><span>Star table</span></button>
            <button type="button" data-table-action="columns"><Eye size={15} aria-hidden="true" /><span>Keys only</span></button>
            <button type="button" data-table-action="jump"><Code2 size={15} aria-hidden="true" /><span>Go to SQL</span></button>
        </div>
    </section>
        <div className="erd-table-appearance-choices" role="group" aria-label="Table appearance">
            <button type="button" data-table-appearance-view="fill"><Paintbrush size={15} aria-hidden="true" /><span>Table color</span><i data-table-fill-preview aria-hidden="true" /><ChevronRight size={13} aria-hidden="true" /></button>
            <button type="button" data-table-appearance-view="text"><Type size={15} aria-hidden="true" /><span>Header text</span><small data-table-header-text-preview>Auto</small><ChevronRight size={13} aria-hidden="true" /></button>
        </div>
        <div className="erd-table-appearance-back" hidden>
            <button type="button" data-table-appearance-view="main" aria-label="Back"><ArrowLeft size={15} aria-hidden="true" /></button>
            <strong data-table-appearance-title>Table color</strong>
        </div>
    </>;
}
