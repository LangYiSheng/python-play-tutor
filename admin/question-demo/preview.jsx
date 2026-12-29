import { useCallback, useLayoutEffect, useState } from 'react'
import { Check, ArrowRight, ArrowLeft, ChevronDown, ArrowLeftRight, Plus, Sparkles } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { InboxPane, showJob } from './inbox'
import { TryLesson } from './try-lesson'
import { lessonPoints } from './lesson.mjs'
import { LessonPlan } from './lesson-plan'
import { queueFor } from './queue.mjs'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, DialogDescription, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { AuthoringContext } from '@/features/assessments/authoring-flow'
import { ActivityWizardModal } from '@/features/assessments/activity-wizard-modal'
import { originLabels, actionName } from '../../demos/question-studio/tasks.mjs'
import { pending, plan, points } from '../../demos/question-studio/model.mjs'
import { nativeId } from '../../demos/question-studio/activity-data.mjs'
import { useDemo, live, update, notify, stash } from './store'
import {
  kindOf,
  task,
  startBatch,
  openActivity,
  launchOther,
  switchMode,
  closeFlow,
  save,
  stageOf,
  currentJobs,
  stateLabel,
  addAlternative,
  insertReady,
  lessonProblem,
} from './workflow.mjs'
import { Generate } from './generate'
import { Review, FinalPaper } from './review'
import { OtherPlan } from './other-plan'
import { sections, bankChapter } from './library.mjs'
import { DemoBank } from './bank'
import { Question as PracticeQuestion } from './question'
import './draw-plan.css'
import './fixed-plan.css'

const stepNames = ['配题', '生成题目', '审题与改题']
const isNative = (w) => nativeId(w.id)
function suspend() {
  update((db, t, w) => {
    stash(db)
    if (!isNative(w) && db.step === 1) w.saved = true
    closeFlow(db)
  })
}
function anotherSet() {
  update((d) => {
    stash(d)
    addAlternative(d)
  })
}
function Tools() {
  const { db, t, w } = useDemo()
  const alternatives = db.extra.filter((x) => x.origin === w.origin)
  const active = alternatives.filter((x) => x.mode)
  if (!isNative(w) || !active.length) return null
  const original = w.id === 'exam' ? '测验题目' : isNative(w) ? '练习题目' : originLabels[w.id]
  return (
    <div className="ml-auto flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
          <ArrowLeftRight />
          切换出题任务
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          {[w, ...active].map((item) => (
            <DropdownMenuItem
              disabled={item.batch === t.batch}
              key={item.batch}
              className="gap-2 px-3 py-2"
              onClick={() => showJob(item)}
            >
              {item.batch === t.batch ? <Check /> : <span className="size-4" />}
              {item.alternative ? '备选题 ' + (alternatives.indexOf(item) + 1) : original}
              <span className="ml-auto text-xs text-muted-foreground">{stateLabel(item)}</span>
            </DropdownMenuItem>
          ))}
          {t.mode && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="gap-2 px-3 py-2" onClick={anotherSet}>
                <Plus />
                另出备选题
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
function StepBar({ back }) {
  const { db, t } = useDemo()
  const showExtra =
    isNative(t) &&
    t.mode &&
    !db.extra.some((x) => x.origin === t.origin && x.mode) &&
    (db.step !== 2 || t.running || t.trial || plan(t).some((s) => !s.q))
  return (
    <nav aria-label="命题步骤" className="wf-steps">
      <div className="wf-line">
        {stepNames.map((name, i) => (
          <div className="wf-line" key={name}>
            {i > 0 && <i className="wf-connector" />}
            <button
              type="button"
              aria-current={i + 1 === db.step ? 'step' : undefined}
              disabled={i + 1 >= db.step || (i === 1 && (!t.mode || t.finished))}
              onClick={() => back(i + 1)}
            >
              <span>{i + 1 < db.step ? <Check size={14} /> : i + 1}</span>
              {name}
            </button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        {showExtra && (
          <Button size="sm" variant="ghost" title="沿用本次要求，另出一组题存入题库" onClick={anotherSet}>
            <Plus />
            另出备选题
          </Button>
        )}
        <span className="wf-meta">{t.alternative && isNative(t) ? '备选题 · 仅存题库' : '本地演示'}</span>
      </div>
    </nav>
  )
}
function Frame({ plan: assembly, children }) {
  const { db, w, t } = useDemo()
  const [confirm, setConfirm] = useState(false)
  useLayoutEffect(() => {
    if (assembly) live.current = { origin: w.origin, plan: assembly }
    return () => {
      live.current = null
    }
  })
  const state = assembly?.state
  const goals = w.id === 'goals'
  const missing = assembly ? assembly.gaps : w.slots.filter((s) => !s.ready).length
  const total = state?.totalTargetCount ?? missing
  const hasJob = !!t.mode
  const canResume = hasJob && (t.running || pending(t).length || t.trial || t.alternative || t.recent.length)
  const lesson = w.lesson && !t.bankOnly && !assembly
  const problem = lesson && !canResume && db.step === 1 ? lessonProblem(db, w) : ''
  const previous = (step) =>
    update((d) => {
      stash(d)
      d.step = step
    })
  function next() {
    if (canResume) {
      previous(stageOf(t))
      return
    }
    if (!missing) {
      if (lesson) {
        let added
        update((d) => {
          added = insertReady(d)
        })
        if (added) notify(`已将 ${added} 道题插入课件`)
        else notify('课件或所选题目有变化，请重新配题。', 'error')
        return
      }
      update((d) => {
        stash(d)
        d.step = 3
        d.panel = null
        task(d).finished = true
      })
      return
    }
    if (!assembly) return update((d) => startBatch(d))
    assembly.prepare()
  }
  function persist(publish) {
    update((db) => save(db, state, publish))
    notify(publish ? '已在演示章节发布「' + state.title + '」' : '已保存「' + state.title + '」草稿')
  }
  const setting = assembly && !assembly.ready
  const available = assembly ? !setting && !assembly.busy : lesson ? !problem : missing > 0
  const label =
    setting && !hasJob
      ? '下一步'
      : canResume
        ? actionName(t)
        : lesson
          ? problem
            ? '下一步'
            : missing
              ? `下一步 · 出 ${missing} 道题`
              : `插入课件 · ${w.slots.length} 题`
          : missing || !assembly
            ? assembly
              ? (state?.freshOnly ? '下一步 · 出 ' : '下一步 · 补 ') + missing + ' 道'
              : '下一步'
            : '查看题目'
  return (
    <>
      <StepBar back={previous} />
      {db.step === 1 ? (
        <>
          <div className="wf-plan">{children}</div>
          <DialogFooter className="wf-footer">
            {problem && (
              <span className="wf-summary text-amber-700 dark:text-amber-400" role="status">
                {problem}
              </span>
            )}
            <Button variant="ghost" onClick={suspend}>
              {setting && !w.saved ? '取消' : '暂存退出'}
            </Button>
            {assembly &&
              available &&
              missing > 0 &&
              assembly.publishable &&
              (!goals ? state.selected.length > 0 : true) &&
              !hasJob && (
                <Button variant="outline" onClick={() => previous(3)}>
                  {goals ? '只用现有题目' : `只用已选的 ${state.selected.length} 题`}
                </Button>
              )}
            {assembly && available && total > 0 && !missing && !hasJob && goals && (
              <Button
                variant="outline"
                title={`审核后加入题库，学生每轮仍抽 ${total} 道`}
                onClick={() => assembly.prepare()}
              >
                <Sparkles />
                再出 {total} 道新题
              </Button>
            )}
            <Button disabled={!available && !(assembly ? hasJob : canResume)} onClick={next}>
              {label}
              <ArrowRight />
            </Button>
          </DialogFooter>
        </>
      ) : db.step === 2 ? (
        <Generate key={t.batch} back={() => previous(1)} suspend={suspend} />
      ) : t.mode ? (
        <Review key={t.batch} back={() => previous(2)} suspend={suspend} />
      ) : (
        <>
          <FinalPaper state={state} />
          <DialogFooter className="wf-footer">
            <Button variant="ghost" onClick={() => previous(1)}>
              <ArrowLeft />
              返回配题
            </Button>
            <span className="wf-summary">
              {assembly && !assembly.publishable ? assembly.reason : assembly ? '' : '题目已保存在演示题库。'}
            </span>
            {assembly ? (
              <>
                <Button variant="outline" disabled={assembly.busy} onClick={() => persist(false)}>
                  保存草稿
                </Button>
                <Button onClick={() => setConfirm(true)} disabled={assembly.busy || !assembly.publishable}>
                  <Check />
                  确认发布
                </Button>
              </>
            ) : (
              <Button onClick={suspend}>完成</Button>
            )}
          </DialogFooter>
          {confirm && (
            <Dialog open onOpenChange={setConfirm}>
              <DialogContent forceRenderBackdrop className="wf-publish sm:max-w-[430px]">
                <DialogTitle>发布这份{w.id === 'exam' ? '测验' : '练习'}？</DialogTitle>
                <DialogDescription>
                  「{state.title}」{goals ? '每轮 ' + total + ' 题' : '共 ' + state.selected.length + ' 题'}
                  。仅更新本地预览，学生不会收到通知。
                </DialogDescription>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirm(false)}>
                    取消
                  </Button>
                  <Button onClick={() => persist(true)}>发布到演示章节</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </>
      )}
    </>
  )
}
function DrawQuestion({ id, showAnswers }) {
  const { db } = useDemo()
  const q = db.bank.find((entry) => entry.id === id)
  return q ? (
    <PracticeQuestion key={id + '-' + showAnswers} q={q} teacher={showAnswers} />
  ) : (
    <p>这道题已不在题库中。</p>
  )
}

export function Preview({ children }) {
  const { db, w } = useDemo()
  const open = useCallback((kind, editing) => update((d) => openActivity(d, kind, editing)), [])
  const [requestedDeck, requestDeck] = useState(null)
  const context = {
    requestedDeck,
    requestDeck,
    open,
    Frame,
    Tools,
    TryLesson,
    lessonResult: db.lessonResult,
    launchLesson: (no, draft) =>
      update((d) => {
        const point = lessonPoints(d).find((p) => points[p][1] === no)
        launchOther(d, draft ? 'single' : 'batch', point, { draft })
      }),
    InboxPane,
    Bank: DemoBank,
    DrawQuestion,
    queue: queueFor(db, currentJobs(db)),
    instanceKey: w.origin + '-' + (w.refresh || 0),
    heading: w.heading,
    initialMode: w.id === 'goals' ? 'goals' : 'fixed',
    initial: w.assembly && {
      ...w.assembly,
      sourceLocked: !!(w.mode && (w.running || w.trial || pending(w).length || w.recent.length)),
    },
    revision: db.revision,
    launch: (id, p) => update((d) => launchOther(d, id, p)),
    prepare: (req, s) => update((d) => startBatch(d, req, s)),
    switchMode: (s) => update((d) => switchMode(d, s)),
  }
  return (
    <AuthoringContext.Provider value={context}>
      {children}
      {!!db.step &&
        (isNative(w) ? (
          <ActivityWizardModal
            open
            courseId={7}
            chapterId={5}
            initialKind={kindOf(w.id)}
            editing={db.activities.find((a) => a.id === w.activityId)}
            onSaved={() => {}}
            onOpenChange={(next) => {
              if (!next) suspend()
            }}
          />
        ) : (
          <Dialog
            open
            onOpenChange={(next) => {
              if (!next) suspend()
            }}
          >
            <DialogContent data-authoring="steps" className="flex flex-col gap-0 overflow-hidden p-0">
              <div className="wf-aux-head">
                <DialogTitle>
                  {w.lesson ? (w.id === 'batch' ? '按知识点推荐插页' : '本页出题') : originLabels[w.id]}
                </DialogTitle>
                {w.lesson && (
                  <span className="wf-meta">
                    {db.scripts[0].title}
                    {w.id === 'single' ? ` · 第 ${w.slide} 页后` : ''}
                  </span>
                )}
                <Tools />
              </div>
              <DialogDescription className="sr-only">
                {sections
                  .filter((s) => w.scope.some((p) => bankChapter(p) === s.id))
                  .map((s) => s.label)
                  .join('、')}
              </DialogDescription>
              <Frame>{w.lesson ? <LessonPlan key={w.origin} /> : <OtherPlan key={w.origin} />}</Frame>
            </DialogContent>
          </Dialog>
        ))}
    </AuthoringContext.Provider>
  )
}
