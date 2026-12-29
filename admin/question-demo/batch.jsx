import { Check, TriangleAlert } from 'lucide-react'
import { kinds, points } from '../../demos/question-studio/model.mjs'
import { Pager } from './question'

// Keep the same navigator while reviewing new questions and previewing the saved activity.
export function QuestionList({ items, active, choose, title, filter, progress, locked = false }) {
  const current = Math.max(0, Math.floor(items.indexOf(active) / 10))
  return (
    <aside className="wf-list">
      <div className="wf-pad">
        <div className="wf-line">
          <h3>{title}</h3>
          <span className="wf-meta ml-auto" aria-live="polite">
            {progress || `${items.length} 题`}
          </span>
        </div>
        {filter}
      </div>
      <div className="wf-items" key={current}>
        {items.slice(current * 10, current * 10 + 10).map((s) => (
          <button
            key={s.id}
            disabled={locked}
            aria-pressed={active === s}
            className="wf-item"
            onClick={() => choose(s)}
          >
            <span className="wf-num">{String(s.number).padStart(2, '0')}</span>
            <span className="min-w-0 flex-1">
              <span className="wf-line">
                <strong>{kinds[s.q.k]}</strong>
                <span className="wf-meta truncate">{points[s.q.p][0]}</span>
                {s.q.risk ? (
                  <span className="wf-risk-tag ml-auto">
                    <TriangleAlert />
                    疑似重复
                  </span>
                ) : s.excluded ? (
                  <span className="wf-meta ml-auto">暂留</span>
                ) : s.origin ? (
                  <span className="wf-meta ml-auto">{s.origin}</span>
                ) : s.q.approved ? (
                  <Check aria-label="已通过" className="ml-auto wf-passed" />
                ) : s.q.edited ? (
                  <span className="wf-meta ml-auto">已修改</span>
                ) : null}
              </span>
              <small>{s.q.stem}</small>
            </span>
          </button>
        ))}
      </div>
      <Pager
        page={current}
        count={items.length}
        set={(p) => {
          if (!locked) choose(items[10 * p])
        }}
        disabled={locked}
      />
    </aside>
  )
}
