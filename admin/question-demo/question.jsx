import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Eye } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { QTypeTag } from '@/features/assessments/studio-v2-shared'
import { names } from '../../demos/question-studio/activity-data.mjs'
import { points } from '../../demos/question-studio/model.mjs'

export function Pager({ page, count, set, disabled = false }) {
  if (count <= 10) return null
  return (
    <div className="wf-line wf-pager">
      <span className="wf-meta">共 {count} 项</span>
      <Button
        size="icon-sm"
        variant="outline"
        aria-label="上一页"
        disabled={disabled || !page}
        onClick={() => set(page - 1)}
      >
        <ArrowLeft />
      </Button>
      {page + 1} / {Math.ceil(count / 10)}
      <Button
        size="icon-sm"
        variant="outline"
        aria-label="下一页"
        disabled={disabled || page + 1 >= Math.ceil(count / 10)}
        onClick={() => set(page + 1)}
      >
        <ArrowRight />
      </Button>
    </div>
  )
}

export const choices = (q) => (q.k === 2 ? ['正确', '错误'] : q.opts || [])
export const solution = (q) =>
  choices(q).length
    ? q.answer
        .split('|')
        .map((s) => {
          const i = choices(q).indexOf(s)
          return i < 0 ? s : String.fromCharCode(65 + i) + ' · ' + s
        })
        .join('，')
    : q.answer
function QuestionBody({ q }) {
  return (
    <>
      <h4>{q.stem}</h4>
      {q.code && <pre>{q.code}</pre>}
      {q.blocks?.map((b, i) => (
        <pre key={i}>
          {i + 1}. {b}
        </pre>
      ))}
      {q.pair?.map((code, i) => (
        <pre key={i}>
          {i ? 'B' : 'A'}. {code}
        </pre>
      ))}
      {q.sample && q.k >= 7 && (
        <>
          <b>公开样例</b>
          <pre>{q.sample}</pre>
        </>
      )}
    </>
  )
}
export function Question({ q, teacher = false, compare = false, tryExercise = false }) {
  const [reveal, toggle] = useState(teacher)
  const [picks, pick] = useState([])
  const [fill, setFill] = useState('')
  const answers = q.k === 1 || q.k === 5 ? q.answer.split('|') : [q.answer]
  const submitted = q.k === 3 ? (fill.trim() ? [fill.trim()] : []) : picks
  const correct =
    tryExercise &&
    submitted.length === answers.length &&
    answers.every((x) => submitted.includes(q.k === 3 ? String(x).trim() : x))
  return (
    <div className="wf-question">
      <div className="wf-line">
        <QTypeTag kind={names[q.k]} />
        <span className="wf-meta">
          {q.difficulty} · {points[q.p][0]}
        </span>
      </div>
      {compare && q.similar ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,280px),1fr))] gap-5">
          <section className="flex min-w-0 flex-col gap-2">
            <b className="text-xs text-muted-foreground">本题</b>
            <QuestionBody q={q} />
          </section>
          <section className="flex min-w-0 flex-col gap-2">
            <b className="text-xs text-muted-foreground">原题</b>
            <QuestionBody q={q.similar} />
          </section>
        </div>
      ) : (
        <QuestionBody q={q} />
      )}
      {choices(q).map((x, i) => (
        <button
          key={i}
          className="wf-choice"
          aria-pressed={picks.includes(x)}
          data-correct={reveal && answers.includes(x)}
          onClick={() => {
            if (tryExercise) toggle(false)
            pick(q.k === 1 ? (picks.includes(x) ? picks.filter((v) => v !== x) : [...picks, x]) : [x])
          }}
        >
          <span>{String.fromCharCode(65 + i)}</span>
          {x}
          {reveal && answers.includes(x) && <Check className="ml-auto" />}
        </button>
      ))}
      {tryExercise && q.k === 3 && (
        <Input
          aria-label="试填答案"
          placeholder="填写答案"
          value={fill}
          onChange={(event) => {
            toggle(false)
            setFill(event.target.value)
          }}
        />
      )}
      <div className="wf-solution">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2.5"
          aria-expanded={reveal}
          onClick={() => toggle(!reveal)}
        >
          {reveal ? (
            <>
              <Check />
              参考答案
            </>
          ) : (
            <>
              <Eye />
              {tryExercise && submitted.length ? '核对答案' : '查看答案与解析'}
            </>
          )}
          {reveal ? <ChevronUp /> : <ChevronDown />}
        </Button>
        {tryExercise && reveal && submitted.length > 0 && (
          <span
            role="status"
            className={correct ? 'text-sm ml-2 text-emerald-700' : 'text-sm ml-2 text-amber-700'}
          >
            {correct ? '回答正确' : '回答有误'}
          </span>
        )}
        {reveal && (
          <>
            {q.k === 4 ? (
              <pre className="wf-sorted-code">
                <code>{q.answer}</code>
              </pre>
            ) : (
              <div className="wf-answer-key">
                {answers.map((x, i) => {
                  const pos = choices(q).indexOf(x)
                  return (
                    <span key={i}>
                      {pos >= 0 && <b>{String.fromCharCode(65 + pos)}</b>}
                      {q.k === 5 ? (i ? '反例输入 ' : '程序 ') + x : x}
                    </span>
                  )
                })}
              </div>
            )}
            <p>{q.explain}</p>
            {q.reference && q.reference !== q.answer && <pre>{q.reference}</pre>}
          </>
        )}
      </div>
    </div>
  )
}
