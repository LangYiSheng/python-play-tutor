import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Layers,
  LoaderCircle,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  SquarePen,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { QTypeTag } from '@/features/assessments/studio-v2-shared'
import { names } from '../../demos/question-studio/activity-data.mjs'
import { kinds, points, angle, plan, pending } from '../../demos/question-studio/model.mjs'
import { stopJob } from '../../demos/question-studio/tasks.mjs'
import { useDemo, update } from './store'
import { bankChapter } from './library.mjs'
import { addAlternative, run } from './workflow.mjs'
import { Pager, Question } from './question'
import { PromptPane } from './prompt-pane'
import { labels, hasSlots, segments } from './references.mjs'
import './motion.css'

function SlotHeading({ slot, slots, todo, select, task }) {
  const [expanded, toggle] = useState(false)
  const index = todo.indexOf(slot)
  const long = task.body.length > 75 || task.body.includes('\n')
  return (
    <section className="wf-slot-heading">
      <div className="wf-line flex-wrap">
        <h3>第 {slots.indexOf(slot) + 1} 题</h3>
        <QTypeTag kind={names[slot.k]} />
        <span className="wf-slot-topic">{points[slot.p][0]}</span>
        {todo.length > 1 && (
          <div className="wf-line ml-auto">
            <Button size="sm" variant="outline" disabled={!index} onClick={() => select(todo[index - 1])}>
              <ChevronLeft />
              上一题
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={index === todo.length - 1}
              onClick={() => select(todo[index + 1])}
            >
              下一题
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      <div className="wf-batch-prompt">
        <div className="wf-meta">
          <Layers />
          整批要求 · {task.difficulty}
          {long && (
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              aria-expanded={expanded}
              onClick={() => toggle(!expanded)}
            >
              {expanded ? '收起' : '展开'}
            </Button>
          )}
        </div>
        <p className={long && !expanded ? 'line-clamp-2' : undefined}>
          {task.body.trim()
            ? segments(task.body).map((part, i) =>
                part.kind ? <span key={i}>{part.label}</span> : part.text,
              )
            : '尚未填写整批要求'}
        </p>
      </div>
    </section>
  )
}

function Trial({ slot, number }) {
  const { t } = useDemo()
  function keep(more) {
    update((db, t) => {
      const x = t.slots.find((s) => s.id === slot.id)
      x.q = { ...slot.q, locked: true }
      t.trial = null
      t.current = x.id
      if (more) run(db)
      else t.mode = 'config'
    })
  }
  return (
    <>
      <div className="wf-line">
        <h3>
          <FlaskConical />
          试出题 · 第 {number} 题
        </h3>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto"
          onClick={() =>
            update((d, t) => {
              t.trial = null
              t.mode = 'config'
            })
          }
        >
          <Pencil />
          调整要求
        </Button>
      </div>
      <Question key={slot.q.stem} q={slot.q} />
      <div className="wf-line">
        <Button
          variant="outline"
          onClick={() =>
            update((d, t) => {
              t.repeat++
              run(d, true, slot.id)
            })
          }
        >
          <RotateCcw />
          换一道
        </Button>
        <Button variant="outline" onClick={() => keep(false)}>
          保留并继续配置
        </Button>
        <Button className="ml-auto" onClick={() => keep(true)}>
          <Check />
          {plan(t).filter((x) => !x.q).length > 1 ? '保留并生成剩余题目' : '保留并审题'}
        </Button>
      </div>
    </>
  )
}
export function Generate({ back, suspend }) {
  const { t } = useDemo()

  const slots = plan(t)
  const [page, turn] = useState(() => Math.floor(Math.max(0, t.targets.indexOf(t.trial?.id)) / 10))
  const [sid, choose] = useState(t.trial?.id ?? null)
  const itemList = useRef(null)
  const todo = slots.filter((s) => !s.q)
  const selected = todo.find((s) => s.id === sid)
  const ready = pending(t).length

  const job = t.running
  const mode = t.trial && t.mode === 'trial'
  // A single pane per phase keeps typing, background progress and focus stable.
  const pane = job ? 'progress' : mode ? 'trial' : (selected?.id ?? 'batch')
  const needsRef = hasSlots(t.body) || todo.some((s) => hasSlots(s.note))
  const valid =
    !needsRef &&
    !!t.body.trim() &&
    todo.length > 0 &&
    todo.length <= 500 &&
    todo.filter((s) => s.k >= 7).length <= 12
  const pointsUsed = [...new Set(slots.map((s) => s.p))]
  const chaptersUsed = new Set(pointsUsed.map(bankChapter)).size
  function selectSlot(slot) {
    turn(Math.floor(slots.indexOf(slot) / 10))
    choose(slot.id)
  }
  useLayoutEffect(() => {
    itemList.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [sid, page])

  const review = () =>
    update((db, t) => {
      t.mode = 'review'
      db.step = 3
    })
  return (
    <>
      <div className="wf-grid wf-generate">
        <aside className="wf-list">
          <div className="wf-pad">
            <div className="wf-line">
              <h3>本批出题计划</h3>
              <b className="ml-auto">{slots.length} 题</b>
            </div>
            <p className="wf-meta mt-1">
              {chaptersUsed > 1 && `${chaptersUsed} 章 · `}
              {pointsUsed.length} 个知识点
              {ready ? ' · 已生成 ' + ready + ' 题' : ''}
            </p>
          </div>
          {!job && !mode && (
            <button className="wf-all" aria-pressed={!selected} onClick={() => choose(null)}>
              <Layers />
              整批命题要求
              <ChevronRight className="ml-auto" />
            </button>
          )}
          <div className="wf-items" ref={itemList} key={page}>
            {slots.slice(page * 10, page * 10 + 10).map((s, i) => (
              <button
                className="wf-item"
                key={s.id}
                disabled={!!s.q || !!mode || !!job}
                aria-pressed={selected?.id === s.id}
                onClick={() => choose(s.id)}
              >
                <span className="wf-num">{String(page * 10 + i + 1).padStart(2, '0')}</span>
                <span className="min-w-0 flex-1">
                  <span className="wf-line">
                    <strong>{kinds[s.k]}</strong>
                    <span className="truncate">
                      {t.lesson && `第 ${points[s.p][1]} 页 · `}
                      {points[s.p][0]}
                    </span>
                  </span>
                  <small>{s.q ? '已生成，待审核' : labels(s.note) || angle(s.k, 10 * page + i)}</small>
                </span>
                {s.q ? <Check className="text-emerald-700" /> : s.note ? <SquarePen /> : <ChevronRight />}
              </button>
            ))}
          </div>
          <Pager page={page} count={slots.length} set={turn} />
        </aside>
        <section className="wf-scroll" key={pane}>
          <div className="wf-editor">
            {job ? (
              <section className="wf-progress">
                <LoaderCircle className="animate-spin" />
                <h2>{job.trial ? '正在试出题' : '正在生成题目'}</h2>
                <p>
                  已完成 {job.i} / {job.ids.length} 题
                </p>
                <progress value={job.i} max={job.ids.length} />
                <p className="wf-meta">暂存退出后可继续备课，进度在顶部「待处理」的后台任务中更新。</p>
                <Button
                  variant="outline"
                  onClick={() =>
                    update((db, t) => {
                      stopJob(t)
                      db.step = t.mode === 'review' ? 3 : 2
                    })
                  }
                >
                  <Square />
                  停止并保留已生成的题
                </Button>
              </section>
            ) : mode ? (
              <Trial slot={t.trial} number={t.targets.indexOf(t.trial.id) + 1} />
            ) : (
              <>
                {selected && (
                  <SlotHeading slot={selected} slots={slots} todo={todo} select={selectSlot} task={t} />
                )}
                <PromptPane slot={selected} />
                {!valid && todo.length > 0 && !hasSlots(selected ? selected.note : t.body) && (
                  <p className="wf-reminder">
                    {needsRef
                      ? '请补齐其他命题要求中的引用。'
                      : !t.body.trim()
                        ? '请先填写整批要求。'
                        : '单批最多 500 题，其中编程题不超过 12 题。'}
                  </p>
                )}
              </>
            )}
          </div>
        </section>
      </div>
      <DialogFooter className="wf-footer">
        <Button variant="ghost" onClick={back}>
          <ArrowLeft />
          上一步
        </Button>
        <span className="wf-summary">{!job && !mode && ready > 0 ? '已保留 ' + ready + ' 题' : ''}</span>
        <Button variant="ghost" onClick={suspend}>
          暂存退出
        </Button>
        {!job && !mode && (
          <>
            {!!ready && (
              <Button variant="outline" onClick={review}>
                继续审题
              </Button>
            )}
            {!!todo.length && (
              <>
                <Button
                  variant="outline"
                  disabled={!valid}
                  onClick={() => update((db) => run(db, true, selected?.id))}
                >
                  <FlaskConical />
                  {selected ? '试出这道题' : '试出 1 题'}
                </Button>
                <Button disabled={!valid} onClick={() => update((db) => run(db))}>
                  <Sparkles />
                  生成 {todo.length} 题
                </Button>
              </>
            )}
          </>
        )}
        {!job && !mode && !todo.length && (
          <Button onClick={() => update(addAlternative)}>
            <Plus />
            再出一批
          </Button>
        )}
      </DialogFooter>
    </>
  )
}
