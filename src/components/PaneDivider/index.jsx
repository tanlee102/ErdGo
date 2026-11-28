/** Shared visible grip and accessible keyboard surface for stacked workbenches. */
import './index.css';

export default function PaneDivider({ label, split }) {
    return <div {...split.dividerProps} className="pane-divider" role="separator" aria-label={label} aria-orientation="horizontal" tabIndex={0} title="Drag to resize · Arrow keys to resize · Double-click to reset" />;
}
