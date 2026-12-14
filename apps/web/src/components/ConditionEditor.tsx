import type { Condition, ConditionOp } from '@proposal/shared';
import { useSession } from '../App';

export const OPS: { op: ConditionOp; label: string }[] = [
  { op: 'eq', label: 'equals' },
  { op: 'neq', label: 'does not equal' },
  { op: 'in', label: 'is one of' },
  { op: 'gt', label: '>' },
  { op: 'gte', label: '≥' },
  { op: 'lt', label: '<' },
  { op: 'lte', label: '≤' },
  { op: 'filled', label: 'is filled in' },
  { op: 'empty', label: 'is empty' },
];

/** Edits a list of "<intake field> <operator> <value>" conditions. */
export function ConditionEditor({ value, onChange, disabled }: { value: Condition[]; onChange: (c: Condition[]) => void; disabled?: boolean }) {
  const { schema } = useSession();
  const set = (i: number, c: Partial<Condition>) => onChange(value.map((x, j) => (j === i ? { ...x, ...c } : x)));
  return (
    <div className="conditions">
      {value.map((c, i) => {
        const field = schema.fields.find((f) => f.key === c.field);
        const noValue = c.op === 'filled' || c.op === 'empty';
        const asList = Array.isArray(c.value) ? c.value : c.value === undefined ? [] : String(c.value).split(',').map((x) => x.trim()).filter(Boolean);
        return (
          <div key={i} className="row wrap cond">
            <select value={c.field} disabled={disabled} onChange={(e) => set(i, { field: e.target.value, value: undefined })}>
              {schema.fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
            <select value={c.op} disabled={disabled} onChange={(e) => set(i, { op: e.target.value as ConditionOp })}>
              {OPS.map((o) => (
                <option key={o.op} value={o.op}>
                  {o.label}
                </option>
              ))}
            </select>
            {!noValue &&
              (c.op === 'in' && field?.options ? (
                <div className="checks">
                  {field.options.map((o) => (
                    <label key={o}>
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={asList.includes(o)}
                        onChange={(e) => set(i, { value: e.target.checked ? [...asList, o] : asList.filter((x) => x !== o) })}
                      />
                      {o}
                    </label>
                  ))}
                </div>
              ) : field?.options && c.op !== 'in' ? (
                <select value={String(c.value ?? '')} disabled={disabled} onChange={(e) => set(i, { value: e.target.value })}>
                  <option value="">—</option>
                  {field.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input
                  value={Array.isArray(c.value) ? c.value.join(', ') : String(c.value ?? '')}
                  disabled={disabled}
                  placeholder={c.op === 'in' ? 'a, b, c' : 'value'}
                  onChange={(e) =>
                    set(i, {
                      value:
                        c.op === 'in'
                          ? e.target.value.split(',').map((x) => x.trim())
                          : field?.type === 'number' && e.target.value !== ''
                            ? Number(e.target.value)
                            : e.target.value,
                    })
                  }
                />
              ))}
            {!disabled && (
              <button className="link small" onClick={() => onChange(value.filter((_, j) => j !== i))}>
                remove
              </button>
            )}
          </div>
        );
      })}
      {!disabled && (
        <button className="small" onClick={() => onChange([...value, { field: schema.fields[0]!.key, op: 'eq', value: '' }])}>
          + condition
        </button>
      )}
    </div>
  );
}
