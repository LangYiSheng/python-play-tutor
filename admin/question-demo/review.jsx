import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  Check,
  ChevronDown,
  Columns2,
  Pencil,
  RotateCcw,
  Sparkles,
  TriangleAlert,
  Undo2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { chapter, chapters, points, newQ, plan } from '../../demos/question-studio/model.mjs'
import { comparisonPool } from '../../demos/question-studio/tasks.mjs'
import { update, useDemo, notify } from './store'
import { AIRevision } from './question-revision'
import { retainSources, topicIds } from './references.mjs'
import { QuestionList } from './batch'
import { Question, choices } from './question'
import { approveAndStore } from './workflow.mjs'
import { regenerateFlagged, canPass, hasPassed, reviewOne } from './queue.mjs'
function ManualEdit({ q, ai, close, apply }) {
  const [draft, set] = useState(q)
  const [selected, select] = useState(() =>
    q.answer
      .split('|')
      .map((x) => choices(q).indexOf(x))
      .filter((i) => i >= 0),
  )
  const opts = choices(draft)
  const answer = opts.length ? selected.map((i) => opts[i]).join('|') : draft.answer
  const valid =
    draft.stem.trim() &&
    answer.trim() &&
    draft.explain.trim() &&
    opts.every((x) => x.trim() && !x.includes('|')) &&
    new Set(opts.map((x) => x.trim())).size === opts.length &&
    (draft.k !== 1 || selected.length >= 2)
  function field(key) {
    return { value: draft[key], onChange: (e) => set({ ...draft, [key]: e.target.value }) }
  }
  function choose(i) {
    if (q.k !== 1) select([i])
    else select(selected.includes(i) ? selected.filter((n) => n !== i) : [...selected, i])
  }
  return (
    <>
      <section className="wf-scroll">
        <div className="wf-editor">
          <h3>{ai ? '手动微调' : '手动改题'}</h3>
          <label className="wf-field">
            题干
            <Textarea rows={2} {...field('stem')} />
          </label>
          {q.code && (
            <label className="wf-field">
              题目代码
              <Textarea className="font-mono" rows={4} {...field('code')} />
            </label>
          )}
          {opts.length ? (
            <div className="wf-field">
              {q.k === 2 ? '正确答案' : '选项与正确答案'}
              <div className={q.k === 2 ? 'flex gap-2' : 'space-y-2'}>
                {opts.map((o, i) => {
                  const label = q.k === 2 ? o : String.fromCharCode(65 + i)
                  return (
                    <div key={i} className="wf-line">
                      <Button
                        size={q.k === 2 ? 'default' : 'icon'}
                        variant={selected.includes(i) ? 'default' : 'outline'}
                        aria-pressed={selected.includes(i)}
                        aria-label={q.k === 2 ? o : '正确选项 ' + label}
                        onClick={() => choose(i)}
                      >
                        {label}
                      </Button>
                      {q.k !== 2 && (
                        <Input
                          aria-label={'选项 ' + label}
                          value={o}
                          onChange={(e) =>
                            set({ ...draft, opts: opts.map((x, j) => (j === i ? e.target.value : x)) })
                          }
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <label className="wf-field">
              参考答案
              <Textarea rows={2} {...field('answer')} />
            </label>
          )}
          <label className="wf-field">
            解析
            <Textarea rows={3} {...field('explain')} />
          </label>
          {!valid && (
            <p className="text-amber-800">
              {draft.k === 1 && selected.length < 2
                ? '请至少选择两个正确答案。'
                : '请补全题干、正确答案和解析，并确保各选项不同。'}
            </p>
          )}
        </div>
      </section>
      <DialogFooter className="wf-footer">
        <Button variant="outline" onClick={close}>
          {ai ? '返回建议' : '取消'}
        </Button>
        <Button
          disabled={!valid}
          onClick={() => apply({ ...draft, answer, ...(draft.k >= 8 ? { reference: answer } : {}) })}
        >
          {ai ? '采用修改' : '保存修改'}
        </Button>
      </DialogFooter>
    </>
  )
}

function Modify({ row, ai, close }) {
  function apply(draft) {
    update((d, t) => {
      const slot = t.slots.find((s) => s.id === row.id)
      const original = { ...row.q }
      delete original.prev
      slot.q = { ...draft, approved: false, edited: true, prev: original }
    })
    close()
  }
  const renderEditor = (q, back) => <ManualEdit q={q} ai={ai} close={back} apply={apply} />
  return ai ? (
    <AIRevision row={row} apply={apply} close={close} renderEditor={renderEditor} />
  ) : (
    renderEditor(row.q, close)
  )
}
export function Review({ back, suspend }) {
  const { t } = useDemo()
  const [editing, edit] = useState(null)
  const [comparing, compare] = useState(null)
  const [onlyRisk, filter] = useState(false)
  // Keep the original question numbers even when only some of this batch were saved.
  const saved = new Set(t.recent)
  const rows = t.slots
    .filter((s) => s.q || saved.has(s.ready?.id))
    .flatMap((s, i) => (s.q ? [{ ...s, number: i + 1 }] : []))
  const flagged = rows.filter((s) => s.q.risk)
  const list = onlyRisk && flagged.length ? flagged : rows
  const row = list.find((s) => s.id === t.current) || list[0]
  const q = row?.q
  const hasCourseware = topicIds.includes(Number(row?.p))
  const ready = rows.filter(canPass).length
  const passed = rows.filter(hasPassed).length
  const lesson = t.lesson && !t.bankOnly
  const bankPicks = lesson && !t.recent.length ? t.slots.filter((s) => s.ready).length : 0
  const individual = passed > 0 || (t.individualBatch != null && t.individualBatch === t.batch)
  const index = list.indexOf(row)
  const batchLabel = lesson
    ? `通过并插入课件 · ${ready + bankPicks} 题`
    : (ready === rows.length ? '整批通过并入库' : '批量通过并入库') + ' · ' + ready + ' 题'
  const choose = (s) => {
    compare(null)
    update((d, t) => (t.current = s.id))
  }
  const change = (fn) =>
    update((d, t) =>
      fn(
        t.slots.find((s) => s.id === row.id),
        t,
        d,
      ),
    )
  function replace() {
    compare(null)
    change((s, t, d) => {
      const prev = { ...s.q }
      delete prev.prev
      s.q = { ...newQ(t, s, plan(t).indexOf(s), (prev.revision || 0) + 1, comparisonPool(d, t)), prev }
      retainSources(t, s, s.q)
    })
  }
  function accept(scope) {
    let count, placement
    update((d) => {
      count = approveAndStore(d, t.batch, scope)
      if (lesson) placement = d.works[t.id].placement
    })
    filter(false)
    compare(null)
    if (count) {
      const summary = placement
        ? `已插入 ${placement.added} 道题` +
          (placement.total > placement.added
            ? `，另有 ${placement.total - placement.added} 道因课件或题库变化未插入`
            : '')
        : count + ' 题已入库'
      notify(summary + (count < rows.length ? '，其余留在待审核' : ''))
    }
  }
  return (
    <>
      <div className="wf-grid wf-review">
        <QuestionList
          title={lesson ? '随堂练习' : t.alternative && t.id !== 'bank' ? '备选题' : '本次题目'}
          progress={!onlyRisk && passed > 0 ? `已通过 ${passed} / ${rows.length} 题` : null}
          active={row}
          items={list}
          choose={choose}
          locked={!!editing}
          filter={
            flagged.length > 0 && (
              <Button
                size="sm"
                variant={onlyRisk ? 'secondary' : 'ghost'}
                disabled={!!editing}
                className="mt-2 text-amber-800 hover:text-amber-900 dark:text-amber-300"
                aria-pressed={onlyRisk}
                onClick={() => {
                  compare(null)
                  filter(!onlyRisk)
                }}
              >
                <TriangleAlert />
                {onlyRisk ? '查看全部题目' : '只看疑似重复 · ' + flagged.length}
              </Button>
            )
          }
        />
        {editing ? (
          <div className="wf-edit-panel">
            <Modify row={row} ai={editing === 'ai'} close={() => edit(null)} />
          </div>
        ) : (
          q && (
            <section className="wf-scroll" key={row.id}>
              <div className="wf-editor">
                <div className="wf-line flex-wrap">
                  {list.length > 1 && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="上一题"
                      disabled={index <= 0}
                      onClick={() => choose(list[index - 1])}
                    >
                      <ChevronLeft />
                    </Button>
                  )}
                  <h3>第 {row.number} 题</h3>
                  {lesson && <span className="wf-meta">插在第 {points[row.p][1]} 页后</span>}
                  {list.length > 1 && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="下一题"
                      disabled={index + 1 >= list.length}
                      onClick={() => choose(list[index + 1])}
                    >
                      <ChevronRight />
                    </Button>
                  )}
                  <div className="ml-auto wf-line flex-wrap">
                    <Button variant="ghost" size="sm" onClick={() => edit('edit')}>
                      <Pencil />
                      手动改题
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => edit('ai')}>
                      <Sparkles />
                      AI 改题
                    </Button>
                    <Button variant="ghost" size="sm" onClick={replace}>
                      <RotateCcw />
                      换一道
                    </Button>
                    {q.prev && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => change((s) => (s.q = { ...q.prev, approved: false }))}
                      >
                        <Undo2 />
                        撤销
                      </Button>
                    )}
                  </div>
                </div>
                {q.risk && (
                  <section className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 dark:bg-amber-950/30">
                    <span className="mr-auto flex items-center gap-1.5 text-sm font-medium text-amber-800 dark:text-amber-300">
                      <TriangleAlert size={16} />
                      与已有题目相似
                    </span>
                    {q.similar && (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-expanded={comparing === row.id}
                        onClick={() => compare(comparing === row.id ? null : row.id)}
                      >
                        <Columns2 />
                        {comparing === row.id ? '收起对比' : '对比原题'}
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        compare(null)
                        filter(false)
                        change((s, task) => {
                          task.current = row.id
                          s.q.risk = false
                          s.q.approved = false
                          s.q.variant = true
                        })
                      }}
                    >
                      <Check />
                      保留此题
                    </Button>
                  </section>
                )}
                <Question
                  key={q.stem + q.answer + q.revision}
                  q={q}
                  teacher
                  compare={q.risk && comparing === row.id}
                />
                <div className="wf-notes">
                  <Collapsible className="min-w-0">
                    <CollapsibleTrigger
                      render={<Button variant="ghost" size="sm" className="group -ml-2.5" />}
                    >
                      <BookOpen />
                      {hasCourseware ? '命题要求与课件' : '命题要求与知识点'}
                      <ChevronDown className="transition-transform group-aria-expanded:rotate-180" />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <p className="whitespace-pre-wrap">{q.hint}</p>
                      <b>
                        {hasCourseware ? '第 ' + points[row.p][1] + ' 页' : chapters[chapter(row.p)]} ·{' '}
                        {points[row.p][0]}
                      </b>
                      <p>{points[row.p][2]}</p>
                    </CollapsibleContent>
                  </Collapsible>
                  {!q.risk && (
                    <label>
                      <Checkbox
                        checked={!!row.excluded}
                        onCheckedChange={(checked) =>
                          change((s) => {
                            s.excluded = checked
                            s.q.approved = false
                          })
                        }
                      />
                      {lesson ? '这题先不插入' : '这题先不入库'}
                    </label>
                  )}
                </div>
              </div>
            </section>
          )
        )}
      </div>
      {!editing && (
        <DialogFooter className="wf-footer">
          <Button variant="ghost" onClick={back}>
            <ArrowLeft />
            上一步
          </Button>
          <div className="wf-summary">
            {bankPicks > 0 && <span>含 {bankPicks} 道已选题库题</span>}
            {flagged.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  compare(null)
                  update((d, t) => regenerateFlagged(d, t))
                  filter(false)
                }}
              >
                <RotateCcw />
                重出 {flagged.length} 道疑似重复题
              </Button>
            )}
            {rows.length > ready && !individual && <span>{rows.length - ready} 题留在待审核</span>}
          </div>
          <Button variant="ghost" onClick={suspend}>
            暂存退出
          </Button>
          {q && (
            <Button
              variant="outline"
              disabled={!canPass(row)}
              onClick={() => {
                compare(null)
                update((d, task) => {
                  if (t.batch === task.batch) reviewOne(task, row.id, !q.approved)
                })
              }}
            >
              {hasPassed(row) ? (
                <>
                  <Undo2 />
                  撤销通过
                </>
              ) : (
                <>
                  通过本题
                  {rows.some((s) => s.id !== row.id && !s.q.approved && !s.excluded) && <ArrowRight />}
                </>
              )}
            </Button>
          )}
          <div className="inline-flex">
            <Button
              disabled={individual ? !passed : !ready}
              className={individual && passed < ready ? 'rounded-r-none' : ''}
              onClick={() => accept(individual ? 'approved' : 'all')}
            >
              <Check />
              {individual && lesson
                ? `插入课件 · ${passed + bankPicks} 题`
                : individual
                  ? passed
                    ? `入库已通过的 ${passed} 题`
                    : '入库已通过的题'
                  : batchLabel}
            </Button>
            {individual && passed < ready && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      aria-label={lesson ? '更多插入方式' : '更多入库方式'}
                      className="rounded-l-none border-l border-background/30 px-2"
                    />
                  }
                >
                  <ChevronDown />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => accept('all')}>{batchLabel}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </DialogFooter>
      )}
    </>
  )
}
export function FinalPaper({ state }) {
  const { db, w } = useDemo()
  const [id, choose] = useState(null)
  const goals = w.id === 'goals'
  const ids = goals
    ? db.bank
        .filter((q) => q.use !== '测验专用' && !q.inExam && q.k < 7 && state?.selectedKpIds.includes(q.p))
        .map((q) => q.id)
    : state?.selected || w.slots.filter((s) => s.ready).map((s) => s.ready.id)
  const qs = ids
    .map((id) => db.bank.find((q) => q.id === id) || w.slots.find((s) => s.ready?.id === id)?.ready)
    .filter(Boolean)
  const items = qs.map((q, i) => ({
    q,
    id: q.id,
    number: i + 1,
    origin: w.recent.includes(q.id) ? '新题' : '',
  }))
  const active = items.find((s) => s.id === id) || items[0]
  return (
    <div className="wf-grid wf-review">
      <QuestionList
        title={goals ? '可抽取的题目' : w.id === 'exam' ? '测验题目' : '练习题目'}
        items={items}
        active={active}
        choose={(s) => choose(s.id)}
      />
      <section className="wf-scroll" key={active?.id}>
        <div className="wf-editor">
          {active && (
            <>
              <div className="wf-line">
                <h3>第 {active.number} 题</h3>
                {goals && <span className="wf-meta ml-auto">每轮抽 {state.totalTargetCount} 题</span>}
              </div>
              <Question q={active.q} teacher />
            </>
          )}
        </div>
      </section>
    </div>
  )
}
