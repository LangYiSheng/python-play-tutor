import { useState } from 'react'
import { ArrowLeft, Check, Code2, Eye, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SelectField } from '@/components/select-field'
import { Textarea } from '@/components/ui/textarea'
import { kinds, points } from '../../demos/question-studio/model.mjs'
import { isPracticeOnly, putQuestion, topics, sections, bankChapter } from './library.mjs'
import { Question } from './question'
import { update } from './store'

const letter = (n) => String.fromCharCode(65 + n)
const truth = ['正确', '错误']
const levels = ['基础', '适中', '挑战']
const uses = ['通用', '测验专用']
const field = 'flex min-w-0 flex-col gap-1.5 text-sm font-medium'
const codeStyle = 'font-mono font-normal md:text-[13px] leading-relaxed'

function Pick({ title, value, options, select, disabled = false }) {
  return (
    <div className={field}>
      {title}
      <SelectField
        aria-label={title}
        className="w-full font-normal"
        value={value}
        onValueChange={(v) => select(typeof value === 'number' ? Number(v) : v)}
        disabled={disabled}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </SelectField>
    </div>
  )
}

function initialFields(q, point) {
  const answer = q?.answer || ''
  const [input = '', output = ''] = q?.sample?.split('\n') || []
  const [program, witness] = answer.split('|')
  const opts = q?.k === 2 ? truth : q?.opts?.length ? q.opts : ['', '', '', '']
  const [ok = '', bad = ''] = q?.compareOutputs || []
  return {
    k: q?.k ?? 0,
    p: q?.p ?? (topics.includes(point) ? point : topics[0]),
    difficulty: q?.difficulty || '适中',
    use: q?.use || '通用',
    stem: q?.stem || '',
    explain: q?.explain || '',
    code: q?.code || '',
    showCode: !!q?.code,
    answer,
    opts,
    picked: answer
      .split('|')
      .filter(Boolean)
      .map((v) => opts.indexOf(v))
      .filter((i) => i >= 0),
    // The local activity player presents the last block first.
    blocks: q?.blocks?.length ? [...q.blocks.slice(1), q.blocks[0]] : ['', '', ''],
    pair: q?.pair || ['', ''],
    program: program === 'B' ? 'B' : 'A',
    witness: witness || '',
    outputs: program === 'B' ? [bad, ok] : [ok, bad],
    reference: q?.reference || '',
    input: input.slice(4),
    output: output.slice(4),
  }
}

// Keep answer keys independent of the option text until the teacher saves.
function prepare(q, d) {
  const { k, p, difficulty } = d
  const item = {
    ...q,
    k,
    p,
    difficulty,
    use: isPracticeOnly(d) ? '通用' : d.use,
    stem: d.stem.trim(),
    explain: d.explain.trim(),
    code: d.code.trimEnd(),
    answer: d.answer.trim(),
    opts: [],
  }
  if (!item.stem) return '请填写题干。'
  if (k <= 2) {
    const options = k === 2 ? truth : d.opts.map((s) => s.trim())
    if (d.picked.some((i) => !options[i])) return '正确选项的内容不能为空。'
    item.opts = options.filter(Boolean)
    if (item.opts.length < 2) return '请至少填写两个选项。'
    if (new Set(item.opts).size !== item.opts.length) return '请检查重复的选项。'
    if (item.opts.some((s) => s.includes('|'))) return '选项中不能使用竖线。'
    if (k === 1 && d.picked.length < 2) return '多选题请选出至少两个正确答案。'
    if (k !== 1 && d.picked.length !== 1) return '请选择正确答案。'
    item.answer = d.picked.map((i) => options[i]).join('|')
  }
  if (k === 4) {
    const blocks = d.blocks.map((s) => s.trimEnd()).filter((s) => s.trim())
    if (blocks.length < 2) return '请至少填写两个代码块。'
    item.blocks = [blocks.at(-1), ...blocks.slice(0, -1)]
    item.answer = blocks.join('\n')
    item.code = ''
  }
  if (k === 5 || k === 6) {
    const witness = (k === 5 ? d.witness : d.answer).trim()
    if (!/^(?:[1-9]\d?|100)$/.test(witness)) return '请填写 1 到 100 之间的整数作为反例输入。'
    if (k === 5) {
      item.code = ''
      item.pair = d.pair.map((s) => s.trimEnd())
      if (item.pair.some((s) => !s.trim()) || item.pair[0] === item.pair[1]) return '请填写两段不同的程序。'
      if (
        d.outputs.some((s) => !String(s).trim() || !Number.isFinite(Number(s))) ||
        +d.outputs[0] === +d.outputs[1]
      )
        return '请输入两个不同的数值，分别表示程序 A、B 的输出。'
      item.compareOutputs = (d.program === 'A' ? d.outputs : [...d.outputs].reverse()).map(Number)
      item.reference = item.pair[d.program === 'A' ? 0 : 1]
      item.answer = d.program + '|' + witness
      item.sample = '输入  ' + witness + '\n输出  ' + item.compareOutputs[0]
    } else {
      item.reference = d.reference.trimEnd()
      if (!item.code || !item.reference || item.code === item.reference)
        return '请分别填写错误程序与正确程序。'
    }
  }
  if (k >= 7) {
    if ((k === 7 || k === 8) && !item.code) return '请填写提供给学生的程序。'
    if (!d.output.trim()) return '请填写公开样例的输出。'
    item.sample = '输入  ' + d.input + '\n输出  ' + d.output
    item.reference = k === 7 ? d.reference.trimEnd() : item.answer
    if (!item.reference) return '请填写完整的参考程序。'
  }
  if (!item.answer) return '请填写参考答案。'
  return item
}

export function BankEdit({ q, point, close, saved }) {
  const [d, set] = useState(() => initialFields(q, point))
  const [error, report] = useState('')
  const [preview, view] = useState(null)
  const { k } = d
  function change(patch) {
    report('')
    set((prev) => ({ ...prev, ...patch }))
  }
  const input = (key) => ({ value: d[key], onChange: (e) => change({ [key]: e.target.value }) })
  const replace = (key, i, value) => change({ [key]: d[key].map((s, j) => (j === i ? value : s)) })
  const textOptions = (values) => values.map((value) => ({ label: value, value }))
  const area = (key, title, code = true, placeholder = '') => (
    <label className={field}>
      {title}
      <Textarea
        spellCheck={!code}
        placeholder={placeholder}
        className={code ? codeStyle : 'font-normal'}
        {...input(key)}
      />
    </label>
  )
  function submit(peek) {
    const draft = prepare(q, d)
    if (typeof draft === 'string') return report(draft)
    if (peek) return view(draft)
    let id
    update((db) => {
      id = putQuestion(db, draft)
    })
    if (id) saved(id, draft.p)
    else report('题目已被使用或已删除，请返回题库查看。')
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="qb-dialog flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-[700px]">
        <DialogHeader>
          <DialogTitle>{preview ? '题目预览' : q ? '编辑题目' : '新建题目'}</DialogTitle>
          <DialogDescription className="sr-only">
            {sections.find((s) => s.id === bankChapter(d.p)).label}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 space-y-4 overflow-y-auto px-1 py-1" key={preview ? 'preview' : 'form'}>
          {preview ? (
            <Question q={preview} teacher />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Pick
                  title="章节"
                  value={bankChapter(d.p)}
                  options={sections.map((s) => ({ value: s.id, label: s.label }))}
                  select={(chapter) => change({ p: chapter * 10 })}
                />
                <Pick
                  title="知识点"
                  value={d.p}
                  options={topics
                    .filter((p) => bankChapter(p) === bankChapter(d.p))
                    .map((value) => ({ value, label: points[value][0] }))}
                  select={(p) => change({ p })}
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Pick
                  title="题型"
                  value={k}
                  disabled={!!q}
                  options={kinds.map((label, value) => ({ label, value }))}
                  select={(v) => change({ k: v, picked: [], answer: '' })}
                />
                <Pick
                  title="难度"
                  value={d.difficulty}
                  options={textOptions(levels)}
                  select={(difficulty) => change({ difficulty })}
                />
                <Pick
                  title="用途"
                  value={isPracticeOnly(d) ? '仅练习' : d.use}
                  disabled={isPracticeOnly(d)}
                  options={textOptions(isPracticeOnly(d) ? ['仅练习'] : uses)}
                  select={(use) => change({ use })}
                />
              </div>
              {area('stem', '题干', false, '输入题目内容')}
              {k <= 3 &&
                (d.showCode ? (
                  area('code', '题目代码（选填）')
                ) : (
                  <Button size="sm" variant="outline" onClick={() => change({ showCode: true })}>
                    <Code2 />
                    添加代码
                  </Button>
                ))}
              {k <= 2 && (
                <section className="space-y-2">
                  <div className="flex items-center gap-2">
                    <b className="font-medium">{k === 2 ? '正确答案' : '选项'}</b>
                    {k !== 2 && (
                      <span className="text-xs text-muted-foreground">
                        点击字母标记正确答案{k === 1 ? '，可多选' : ''}
                      </span>
                    )}
                  </div>
                  <div className={k === 2 ? 'flex gap-2' : 'space-y-2'}>
                    {(k === 2 ? truth : d.opts).map((value, i) => {
                      const selected = d.picked.includes(i)
                      const label = k === 2 ? value : letter(i)
                      return (
                        <div className="flex items-center gap-2" key={i}>
                          <Button
                            size={k === 2 ? 'default' : 'icon'}
                            variant={selected ? 'default' : 'outline'}
                            aria-pressed={selected}
                            aria-label={k === 2 ? label : '正确选项 ' + label}
                            onClick={() =>
                              change({
                                picked:
                                  k !== 1
                                    ? [i]
                                    : selected
                                      ? d.picked.filter((n) => n !== i)
                                      : [...d.picked, i],
                              })
                            }
                          >
                            {label}
                          </Button>
                          {k !== 2 && (
                            <>
                              <Input
                                value={value}
                                aria-label={'选项 ' + label}
                                placeholder={'选项 ' + label}
                                onChange={(e) => replace('opts', i, e.target.value)}
                              />
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={'移除选项 ' + label}
                                disabled={d.opts.length <= 2}
                                onClick={() =>
                                  change({
                                    opts: d.opts.filter((_, j) => j !== i),
                                    picked: d.picked.filter((n) => n !== i).map((n) => (n > i ? n - 1 : n)),
                                  })
                                }
                              >
                                <X />
                              </Button>
                            </>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  {k !== 2 && d.opts.length < 26 && (
                    <Button variant="ghost" size="sm" onClick={() => change({ opts: [...d.opts, ''] })}>
                      <Plus />
                      添加选项
                    </Button>
                  )}
                </section>
              )}
              {k === 3 && area('answer', '参考答案', false)}
              {k === 4 && (
                <section className="space-y-2">
                  <div className="font-medium">
                    代码块{' '}
                    <span className="text-xs font-normal text-muted-foreground">
                      按正确顺序填写，出题时自动打乱
                    </span>
                  </div>
                  {d.blocks.map((v, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span>{i + 1}</span>
                      <Textarea
                        aria-label={'代码块 ' + (i + 1)}
                        className={codeStyle}
                        value={v}
                        onChange={(e) => replace('blocks', i, e.target.value)}
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={'移除代码块 ' + (i + 1)}
                        disabled={d.blocks.length <= 2}
                        onClick={() => change({ blocks: d.blocks.filter((_, j) => j !== i) })}
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" onClick={() => change({ blocks: [...d.blocks, ''] })}>
                    <Plus />
                    添加代码块
                  </Button>
                </section>
              )}
              {k === 5 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {d.pair.map((v, i) => (
                    <label key={i} className={field}>
                      程序 {letter(i)}
                      <Textarea
                        value={v}
                        className={codeStyle}
                        onChange={(e) => replace('pair', i, e.target.value)}
                      />
                    </label>
                  ))}
                  <Pick
                    title="正确程序"
                    options={textOptions(['A', 'B'])}
                    value={d.program}
                    select={(program) => change({ program })}
                  />
                  <label className={field}>
                    反例输入
                    <Input {...input('witness')} placeholder="1 至 100 的整数" />
                  </label>
                  {d.outputs.map((v, i) => (
                    <label key={i} className={field}>
                      程序 {letter(i)} 的输出
                      <Input value={v} onChange={(e) => replace('outputs', i, e.target.value)} />
                    </label>
                  ))}
                </div>
              )}
              {k === 6 && (
                <>
                  {area('code', '错误程序')}
                  {area('reference', '正确程序')}
                  <label className={field}>
                    反例输入
                    <Input {...input('answer')} placeholder="1 至 100 的整数" />
                  </label>
                </>
              )}
              {k >= 7 && (
                <>
                  {area('code', k === 7 ? '待补全程序' : k === 8 ? '待修改程序' : '起始代码（选填）')}
                  {k === 7 && area('answer', '填空答案')}
                  {area(k === 7 ? 'reference' : 'answer', '参考程序')}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className={field}>
                      公开样例 · 输入
                      <Input {...input('input')} placeholder="无输入可留空" />
                    </label>
                    <label className={field}>
                      公开样例 · 输出
                      <Input {...input('output')} />
                    </label>
                  </div>
                </>
              )}
              {area('explain', '解析（选填）', false, '写下解题思路或常见错误')}
            </>
          )}
        </div>
        <DialogFooter className="flex-row flex-wrap items-center">
          {error && (
            <p role="alert" className="w-full text-sm text-destructive">
              {error}
            </p>
          )}
          <Button variant="ghost" className="mr-auto" onClick={() => (preview ? view(null) : submit(true))}>
            {preview ? (
              <>
                <ArrowLeft />
                继续编辑
              </>
            ) : (
              <>
                <Eye />
                预览
              </>
            )}
          </Button>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
          <Button onClick={() => submit(false)}>
            <Check />
            {q ? '保存修改' : '保存入库'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
