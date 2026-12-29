import { useState } from 'react'
import { ArrowLeft, Check, Columns2, Eye, Pencil, PencilLine, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { points } from '../../demos/question-studio/model.mjs'
import { Composer } from './composer'
import { hasSlots, labels, sources, topicIds } from './references.mjs'
import { Question } from './question'
import './question-revision.css'

const shortcuts = [
  ['换个场景', '换成校园签到场景。'],
  ['补充解析', '在解析中说明易错点。'],
  ['降低难度', '降低难度。', '基础'],
  ['提高难度', '提高难度。', '挑战'],
]

// Local preview only. The suggested wording never changes an answer or executes code.
function suggest(q, instruction) {
  const result = { ...q }
  if (/场景|校园|签到|库存|图书馆/.test(instruction)) {
    const context = /库存/.test(instruction)
      ? '仓库正在核算当日库存。'
      : /图书馆/.test(instruction)
        ? '图书馆正在统计当天的借阅记录。'
        : '学校正在核对社团签到记录。'
    result.stem =
      context +
      q.stem.replace(
        /^(学校正在核对社团签到记录。|仓库正在核算当日库存。|图书馆正在统计当天的借阅记录。)/,
        '',
      )
  }
  if (/简化|精简/.test(instruction)) {
    result.stem = result.stem
      .replace('下列程序运行后，输出结果是多少？', '程序输出什么？')
      .replace('请在空格中填写', '填写')
      .replace('程序最终统计了多少项？', '共多少项？')
  }
  if (/解析|易错/.test(instruction) && !q.explain?.includes(points[q.p][2])) {
    result.explain = [q.explain, '易错点：' + points[q.p][2]].filter(Boolean).join('\n')
  }
  if (/降低|简单|基础/.test(instruction)) result.difficulty = '基础'
  if (/提高|挑战|加大难度/.test(instruction)) result.difficulty = '挑战'
  const refs = sources(instruction)
  if (refs.length) {
    const added = refs.map((p) => points[p][2]).filter((text) => !result.explain?.includes(text))
    if (added.length) result.explain = [result.explain, ...added].filter(Boolean).join('\n')
    result.refs = [...new Set([...(q.refs || []), ...refs])]
  }
  result.hint = [q.hint, '改题要求 · ' + labels(instruction)].filter(Boolean).join('\n')
  return result
}

const cited = (q) =>
  (q.refs || [])
    .map((p) => (topicIds.includes(p) ? '第 ' + points[p][1] + ' 页 · ' + points[p][0] : points[p]?.[0] || p))
    .join('\n')
function differences(q, next) {
  return [
    ['题干', q.stem, next.stem],
    ['难度', q.difficulty, next.difficulty],
    ['解析', q.explain, next.explain],
    ['引用资料', cited(q), cited(next)],
  ].filter(([, a, b]) => a !== b)
}

function Difference({ before = '', after = '' }) {
  let left = 0,
    right = 0
  while (left < before.length && before[left] === after[left]) left++
  while (
    right < Math.min(before.length, after.length) - left &&
    before.at(-right - 1) === after.at(-right - 1)
  )
    right++
  return (
    <div className="qr-changes">
      {[before, after].map((text, i) => (
        <div key={i}>
          <b>{i ? '修改建议' : '原题'}</b>
          <p>
            {text.slice(0, left)}
            <mark>{text.slice(left, text.length - right)}</mark>
            {text.slice(text.length - right)}
            {!text && '无'}
          </p>
        </div>
      ))}
    </div>
  )
}

export function AIRevision({ row, close, apply, renderEditor }) {
  const q = row.q
  const [instruction, type] = useState('')
  const [proposal, setProposal] = useState(null)
  const [message, report] = useState('')
  const [preview, view] = useState(false)
  const [fineTune, edit] = useState(false)
  function revise() {
    const draft = suggest(q, instruction)
    if (!differences(q, draft).length) return report('这次没有改动。试试快捷要求，或返回手动改题。')
    setProposal(draft)
    view(false)
  }
  function change(value) {
    report('')
    type(value)
  }
  function toggle(phrase, level) {
    if (instruction.includes(phrase)) return change(instruction.replace(phrase, '').trim())
    const text = level ? instruction.replace(/降低难度。|提高难度。/g, '').trim() : instruction
    change([text, phrase].filter(Boolean).join(' '))
  }
  if (fineTune) return renderEditor(proposal, () => edit(false))
  if (proposal)
    return (
      <>
        <section className="wf-scroll" key="comparison">
          <div className="wf-editor qr-results">
            <div className="wf-line flex-wrap">
              <h3>
                <Sparkles />第 {row.number} 题 · 修改建议
              </h3>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => view(!preview)}>
                {preview ? (
                  <>
                    <Columns2 />
                    对比修改
                  </>
                ) : (
                  <>
                    <Eye />
                    预览整题
                  </>
                )}
              </Button>
            </div>
            {preview ? (
              <Question teacher q={proposal} />
            ) : (
              <>
                {differences(q, proposal).map(([label, before, after]) => (
                  <section key={label} className="qr-field">
                    <h4>{label}</h4>
                    <Difference before={before} after={after} />
                  </section>
                ))}
              </>
            )}
          </div>
        </section>
        <DialogFooter className="wf-footer">
          <Button variant="ghost" className="mr-auto" onClick={() => setProposal(null)}>
            <ArrowLeft />
            调整要求
          </Button>
          <Button variant="ghost" onClick={close}>
            取消
          </Button>
          <Button variant="outline" onClick={() => edit(true)}>
            <Pencil />
            手动微调
          </Button>
          <Button onClick={() => apply(proposal)}>
            <Check />
            采用建议
          </Button>
        </DialogFooter>
      </>
    )
  return (
    <>
      <section className="wf-scroll" key="original">
        <div className="wf-editor qr-original">
          <h3>第 {row.number} 题 · 原题</h3>
          <Question teacher q={q} />
        </div>
      </section>
      <div className="qr-request">
        <div className="wf-editor">
          <PencilLine className="qr-pen" aria-hidden />
          <Composer
            label="修改要求"
            focusPoint={q.p}
            compact
            value={instruction}
            onChange={change}
            placeholder="想怎么改这道题？按 @ 引用资料"
            extra={
              <>
                {shortcuts
                  .filter(([, , level]) => !level || level !== q.difficulty)
                  .map(([text, phrase, level]) => (
                    <Button
                      size="sm"
                      key={text}
                      variant="ghost"
                      aria-pressed={instruction.includes(phrase)}
                      disabled={
                        !instruction.includes(phrase) && instruction.length + phrase.length + 1 > 1500
                      }
                      onClick={() => toggle(phrase, level)}
                    >
                      {text}
                    </Button>
                  ))}
                <div className="qr-actions">
                  <Button variant="ghost" onClick={close}>
                    取消
                  </Button>
                  <Button disabled={!instruction.trim() || hasSlots(instruction)} onClick={revise}>
                    <Sparkles />
                    生成修改建议
                  </Button>
                </div>
              </>
            }
          />
          {message && (
            <p role="status" className="text-sm text-amber-800 dark:text-amber-300">
              {message}
            </p>
          )}
        </div>
      </div>
    </>
  )
}
