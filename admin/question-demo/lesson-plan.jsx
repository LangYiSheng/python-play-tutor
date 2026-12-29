import { useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Plus,
  Presentation,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { MatrixQuantity } from '@/features/assessments/matrix-quantity'
import { QuestionSource } from '@/features/assessments/question-source'
import { colors, kinds, pending, points } from '../../demos/question-studio/model.mjs'
import { choicesAt, insertedAt, lessonPoints, setAmount, setLessonSource, togglePage, toggleQuestion } from './lesson.mjs'
import { Pager, Question } from './question'
import { Slide } from './slide'
import { update, useDemo } from './store'
import './draw-plan.css'
import './lesson-plan.css'

const types = kinds.slice(0, 4)
const pageLabel = (p) => '第 ' + points[p][1] + ' 页'

function TypeLabel({ k }) {
  return (
    <span className="dp-pill">
      <i className="dp-dot" style={{ background: colors[k] }} />
      {types[k]}
    </span>
  )
}

function PagePreview({ deck, pages, current, select }) {
  const index = pages.indexOf(current)
  const script = deck?.pages.find((x) => x.p === current)?.text
  return (
    <aside className="lp-preview" aria-label="课件预览">
      <header className="lp-header">
        <h3>
          <Presentation size={16} />
          课件预览
        </h3>
        <div className="dp-flex">
          {pages.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="上一个知识点"
              disabled={!index}
              onClick={() => select(pages[index - 1])}
            >
              <ChevronLeft />
            </Button>
          )}
          <span className="lp-page">{pageLabel(current)}</span>
          {pages.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="下一个知识点"
              disabled={index === pages.length - 1}
              onClick={() => select(pages[index + 1])}
            >
              <ChevronRight />
            </Button>
          )}
        </div>
      </header>
      <div key={current} className="lp-preview-content tab-panel-enter">
        <Slide p={current} />
        {script?.trim() && (
          <div className="lp-script">
            <h4>
              <FileText size={15} />
              本页讲稿
            </h4>
            <p>{script}</p>
          </div>
        )}
      </div>
    </aside>
  )
}

function Distribution({ rows, current, select, batch, locked, allNew }) {
  const possible = rows.filter((r) => r.usedCount < 5)
  const chosen = possible.filter((r) => r.enabled).length
  const all = possible.length > 0 && chosen === possible.length
  const changes = rows.flatMap((r) => r.added)
  const fromBank = changes.filter((s) => s.ready).length
  const toggleAll = () =>
    update((db, t, w) => {
      for (const r of possible) if (r.enabled === all) togglePage(db, w, r.p, !all)
    })
  return (
    <section className="lp-distribution">
      <header className="lp-header lp-plan-header">
        <h3>
          题型分布<span className="dp-sub">每页最多 5 道</span>
        </h3>
        <QuestionSource
          freshOnly={allNew}
          onChange={(fresh) => update((db, t, w) => setLessonSource(db, w, fresh))}
          disabled={locked}
        />
        <div className="dp-counts" role="status">
          {!allNew && (
            <span>
              题库选用 <b>{fromBank}</b> 道
            </span>
          )}
          <span className="dp-flex dp-accent">
            <Sparkles />
            AI 出 <b>{changes.length - fromBank}</b> 道
          </span>
        </div>
      </header>
      <div className="lp-matrix dp-matrix">
        <Table aria-label="随堂练习题型分布">
          <TableHeader>
            <TableRow>
              <TableHead>
                <span className="lp-topic">
                  {batch && (
                    <Checkbox
                      aria-label="全选可出题页"
                      checked={all || (chosen ? 'indeterminate' : false)}
                      disabled={locked || !possible.length}
                      onCheckedChange={toggleAll}
                    />
                  )}
                  <span className="lp-number">页码</span>知识点
                </span>
              </TableHead>
              {types.map((label, k) => (
                <TableHead key={label}>
                  <TypeLabel k={k} />
                </TableHead>
              ))}
              <TableHead>新增</TableHead>
              <TableHead>已插入</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ p, added, enabled, usedCount }) => {
              const full = usedCount >= 5
              const left = Math.max(0, 5 - usedCount - added.length)
              return (
                <TableRow key={p} onFocusCapture={() => select(p)} onClick={() => select(p)}>
                  <TableHead scope="row">
                    <span className="lp-topic">
                      {batch && (
                        <Checkbox
                          checked={enabled}
                          aria-label={'选择' + pageLabel(p)}
                          disabled={locked || full}
                          onCheckedChange={(on) => update((db, t, w) => togglePage(db, w, p, on))}
                        />
                      )}
                      <button
                        type="button"
                        className="lp-select"
                        aria-label={'预览' + pageLabel(p) + ' ' + points[p][0]}
                        aria-pressed={current === p}
                        onClick={() => select(p)}
                      >
                        <span className="lp-number">{points[p][1]}</span>
                        <span>{points[p][0]}</span>
                      </button>
                    </span>
                  </TableHead>
                  {types.map((kind, k) => {
                    const count = added.filter((s) => s.k === k).length
                    return (
                      <TableCell key={kind}>
                        <MatrixQuantity
                          name={pageLabel(p) + ' ' + kind}
                          value={count}
                          min={0}
                          max={count + left}
                          locked={locked || full}
                          color={colors[k]}
                          onChange={(n) => update((db, t, w) => setAmount(db, w, p, k, n))}
                        />
                      </TableCell>
                    )
                  })}
                  <TableCell>
                    {enabled && !full && !added.length ? (
                      <span className="lp-missing">未配</span>
                    ) : (
                      <b>{enabled && !full ? added.length : '—'}</b>
                    )}
                  </TableCell>
                  <TableCell>
                    <span className="dp-sub">{full ? '已满' : usedCount}</span>
                  </TableCell>
                </TableRow>
              )
            })}
            {batch && (
              <TableRow className="dp-total">
                <TableHead scope="row">合计</TableHead>
                {types.map((label, k) => (
                  <TableCell key={label}>{changes.filter((s) => s.k === k).length || '—'}</TableCell>
                ))}
                <TableCell>{changes.length}</TableCell>
                <TableCell>{rows.reduce((n, r) => n + r.usedCount, 0)}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {locked && <p className="lp-hint">已开始出题，暂时不能调整题量。</p>}
    </section>
  )
}

function PageQuestions({ row, locked, batch, allNew }) {
  const { p, used, usedCount, available, added } = row
  const [expanded, expand] = useState(null)
  const [page, setPage] = useState(0)
  const unavailable = added.flatMap((s) =>
    s.ready && !available.some((q) => q.id === s.ready.id && q.k === s.k) ? [s.ready] : [],
  )
  const list = allNew ? used : [
    ...unavailable,
    ...[...used, ...available].filter((q) => !unavailable.some((x) => q.id === x.id)),
  ]
  const index = Math.max(0, Math.min(page, Math.ceil(list.length / 10) - 1))
  const ai = added.filter((s) => !s.ready)
  const full = usedCount + added.length >= 5
  if (allNew && !used.length) return null
  return (
    <section className="lp-choices tab-panel-enter" aria-label={pageLabel(p) + '选题'}>
      <header className="lp-header">
        <h3>{pageLabel(p)} · {allNew ? '已有题目' : '题库选题'}</h3>
        {batch && !allNew && (
          <span className="dp-sub">
            {usedCount === 5
              ? '已满 5 道'
              : '已选 ' + (added.length - ai.length) + ' 道 · AI 出 ' + ai.length + ' 道'}
          </span>
        )}
      </header>
      {list.slice(index * 10, index * 10 + 10).map((q) => {
        const inserted = used.includes(q)
        const selected = added.some((s) => s.ready?.id === q.id)
        const replaces = ai.some((s) => s.k === q.k)
        const noSpace = full && !selected && !replaces
        const action = selected ? '改用 AI' : '选用'
        return (
          <Collapsible
            key={q.id}
            className="lp-choice"
            open={expanded === q.id}
            onOpenChange={(open) => expand(open ? q.id : null)}
          >
            <div className="lp-question-row">
              <CollapsibleTrigger className="lp-stem" aria-label={'预览题目 ' + q.id + ' ' + q.stem}>
                <ChevronDown className="transition-transform duration-200 motion-reduce:transition-none" />
                <TypeLabel k={q.k} />
                <span className="lp-text">{q.stem}</span>
              </CollapsibleTrigger>
              {inserted ? (
                <span className="dp-sub">已插入</span>
              ) : (
                <>
                  {unavailable.includes(q) ? (
                    <span className="text-destructive">已不可用</span>
                  ) : (
                    selected && (
                      <span className="dp-flex dp-accent">
                        <Check />
                        已选
                      </span>
                    )
                  )}
                  <Button
                    type="button"
                    variant={selected ? 'ghost' : 'outline'}
                    size="sm"
                    aria-label={action + ' ' + q.id}
                    disabled={locked || noSpace}
                    title={
                      noSpace
                        ? '本页已满 5 道，请先减少题量'
                        : !selected && replaces
                          ? '使用这道题，少生成一道'
                          : undefined
                    }
                    onClick={() => update((db, t, w) => toggleQuestion(db, w, q, !selected))}
                  >
                    {selected ? <Sparkles /> : replaces ? <ArrowLeftRight /> : <Plus />}
                    {action}
                  </Button>
                </>
              )}
            </div>
            <CollapsibleContent>
              <div className="lp-question">
                <Question q={q} teacher />
              </div>
            </CollapsibleContent>
          </Collapsible>
        )
      })}
      {!list.length && <p className="lp-empty">本页暂无可选题目，新增题目由 AI 生成。</p>}
      <Pager page={index} count={list.length} set={setPage} />
    </section>
  )
}

export function LessonPlan() {
  const { db, t, w } = useDemo()
  const batch = w.id === 'batch'
  const pages = lessonPoints(db).filter((p) => batch || w.scope.includes(p))
  const [target, select] = useState(() => w.previewPoint ?? pages.find((p) => points[p][1] === w.slide))
  const current = pages.includes(target) ? target : pages[0]
  const locked = !!(t.running || t.trial || pending(t).length || t.alternative || t.recent.length || t.finished)
  const allNew = !!w.allNew
  const existing = !batch ? w.lessonDraft?.existingQuestionIds : null
  const rows = pages.map((p) => {
    const used = existing
      ? existing.map((id) => db.bank.find((q) => q.id === id)).filter(Boolean)
      : insertedAt(db, p)
    return {
      p,
      enabled: w.scope.includes(p),
      used,
      usedCount: existing?.length ?? used.length,
      available: allNew ? [] : choicesAt(db, p, w),
      added: w.slots.filter((s) => s.p === p && !(w.recent.length && s.ready)),
    }
  })
  const active = rows.find((r) => r.p === current)
  if (!active) return <div className="lp-empty">课件中还没有可出题的知识点。</div>
  return (
    <div className="lp-shell">
      <PagePreview deck={db.scripts?.[0]} pages={pages} current={current} select={select} />
      <div className="lp-main dp-plan">
        <Distribution rows={rows} batch={batch} current={current} select={select} locked={locked} allNew={allNew} />
        <PageQuestions key={current} row={active} locked={locked} batch={batch} allNew={allNew} />
      </div>
    </div>
  )
}
