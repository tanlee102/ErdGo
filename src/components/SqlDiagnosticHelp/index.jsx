import { getSqlDiagnosticHelp } from '@/lib/sqlDiagnosticHelp';
import './index.css';

/** Local next-step text, shared by SQL diagnostics and execution feedback. */
export default function SqlDiagnosticHelp({ diagnostic, id }) {
    const help = getSqlDiagnosticHelp(diagnostic);
    return help ? <span id={id} className="sql-diagnostic-help">Try this: {help}</span> : null;
}
