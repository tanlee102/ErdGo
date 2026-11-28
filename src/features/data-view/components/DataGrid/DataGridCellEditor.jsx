import { gridInputHint, gridInputMode, gridTemporalInput, gridValueChoices } from '../../lib/dataGridPresentation';

/** Only declared finite domains get a value selector; other scalars edit directly. */
export default function DataGridCellEditor({ column, value, onChange, label, onKeyDown, onFocus, disabled, inputRef, multiline = false, required = false }) {
    const choices = gridValueChoices(column);
    const props = { ref: inputRef, 'aria-label': label, 'data-value-mode': value.mode, 'data-required': required,
        onKeyDown, onFocus, disabled, title: gridInputHint(column, value.mode) };
    if (choices.length) {
        const chosen = value.mode === 'value' ? choices.findIndex(choice => choice === value.text) : -1;
        return <select {...props} className="dg-domain-editor" value={chosen < 0 ? '' : String(chosen)} onChange={event => {
            const index = Number(event.target.value);
            if (event.target.value !== '' && Number.isInteger(index) && index >= 0 && index < choices.length) onChange({ mode: 'value', text: choices[index] });
        }}>
            {chosen < 0 && <option value="" disabled>{value.mode === 'value' && value.text ? value.text : value.mode === 'value' ? 'Choose value…' : gridInputHint(column, value.mode)}</option>}
            {choices.map((choice, index) => <option key={index} value={String(index)}>{choice === '' ? '(empty text)' : choice}</option>)}
        </select>;
    }
    const temporal = gridTemporalInput(column, value);
    if (temporal) return <input {...props} type={temporal.type} step={temporal.step} value={temporal.value}
        onChange={event => onChange({ mode: 'value', text: temporal.toText(event.target.value) })} autoComplete="off" />;
    const textProps = { ...props, inputMode: gridInputMode(column), placeholder: gridInputHint(column, value.mode), value: value.mode === 'value' ? value.text : '',
        onChange: event => onChange({ mode: 'value', text: event.target.value }), spellCheck: false, autoComplete: 'off' };
    return multiline ? <textarea {...textProps} rows={1} /> : <input {...textProps} />;
}
