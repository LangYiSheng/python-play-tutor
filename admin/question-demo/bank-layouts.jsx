import { useId, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, ChevronRight, Layers, Pencil, Plus, Search, Sparkles, X } from 'lucide-react'
import { Pager } from '@/components/common'
import { SelectField } from '@/components/select-field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Table, TableHeader, TableBody, TableRow, TableCell, TableHead } from '@/components/ui/table'
import { points, kinds, colors } from '../../demos/question-studio/model.mjs'
import { sections, topicTitle, isPracticeOnly } from './library.mjs'
import { choices, Question } from './question'

function Kind({ q }) {
  return (
    <span className="qb-kind">
      <i style={{ background: colors[q.k] }} />
      {kinds[q.k]}
    </span>
  )
}
const number = (i) => String(i).padStart(2, '0')
const codeOf = (q) => q.blocks?.join('\n') || q.pair?.join('\n') || q.code || q.sample || ''
function cue(q) {
  const lines = codeOf(q)
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!lines.length) return q.opts?.join(' · ') || ''
  if (q.p === 51 || q.p === 60 || q.p === 61) return lines.slice(0, 2).join('   ')
  const main = lines.find((s) => s.startsWith('for ') || s.startsWith('if ') || s.startsWith('score '))
  return main || lines[0]
}
export function Tree({ chapter, topic, rows, onScope }) {
  const [expanded, expand] = useState([Number(chapter) || 5])
  const tree = useRef(null)
  useLayoutEffect(() => {
    // Keep the selected topic visible when a matrix click changes a long directory.
    const nav = tree.current
    if (nav.scrollHeight <= nav.clientHeight) return
    const selected = nav.querySelector('button[aria-pressed="true"]')
    if (!selected) return
    const bounds = nav.getBoundingClientRect()
    const item = selected.getBoundingClientRect()
    if (item.top < bounds.top || item.bottom > bounds.bottom)
      nav.scrollTop += item.top - bounds.top - (bounds.height - item.height) / 2
  }, [chapter, topic, expanded])
  const counts = new Map()
  for (const q of rows) counts.set(q.p, (counts.get(q.p) || 0) + 1)
  return (
    <nav
      className="qb-tree"
      ref={tree}
      aria-label="章节与知识点"
      data-long={sections.length > 10 || sections.some((s) => s.topics.length > 10)}
    >
      <Button
        className="qb-all"
        variant="ghost"
        aria-pressed={!chapter && !topic}
        onClick={() => onScope('')}
      >
        <Layers />
        全部章节<span>{rows.length}</span>
      </Button>
      {sections.map((s) => {
        const opened = expanded.includes(s.id),
          count = s.topics.reduce((sum, p) => sum + (counts.get(p) || 0), 0)
        const active = Number(chapter) === s.id
        return (
          <Collapsible
            className="qb-branch"
            key={s.id}
            open={opened}
            onOpenChange={(open) => expand(open ? [...expanded, s.id] : expanded.filter((i) => i !== s.id))}
          >
            <div className="qb-node" data-active={active && !topic}>
              <CollapsibleTrigger
                render={<Button size="icon-sm" variant="ghost" />}
                aria-label={(opened ? '收起' : '展开') + s.name}
              >
                <ChevronRight className="qb-fold-icon" />
              </CollapsibleTrigger>
              <button
                aria-pressed={active && !topic}
                onClick={() => {
                  if (!opened) expand([...expanded, s.id])
                  onScope(s.id)
                }}
              >
                <b>{number(s.id)}</b>
                {s.name}
                <span>{count}</span>
              </button>
            </div>
            <CollapsibleContent className="qb-branch-panel">
              <div className="qb-leaves">
                {s.topics.map((p) => (
                  <button key={p} aria-pressed={Number(topic) === p} onClick={() => onScope(s.id, p)}>
                    <span>{points[p][0]}</span>
                    <small>{counts.get(p) || 0}</small>
                  </button>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )
      })}
    </nav>
  )
}

function Pick({ q, selection }) {
  return (
    <Checkbox
      aria-label={'选择 ' + q.id}
      disabled={!!q.refsIn.length}
      checked={selection.ids.includes(q.id)}
      onCheckedChange={(on) => selection.toggle([q.id], on)}
    />
  )
}
function Line({ q, edit, options, open, selection, focus }) {
  const expanded = focus === q.id
  const target = useId()
  const element = useRef(null)
  const inUse = q.refsIn.length > 0
  const usage = isPracticeOnly(q) ? '仅练习' : q.use
  const optionCount = q.code && q.k <= 2 ? choices(q).length : 0
  useLayoutEffect(() => {
    if (!expanded || !element.current) return
    const box = element.current.getBoundingClientRect()
    if (box.top < 60 || box.bottom > window.innerHeight) {
      element.current.scrollIntoView?.({ block: box.height > window.innerHeight - 90 ? 'start' : 'nearest' })
    }
  }, [expanded])
  return (
    <article className="qb-entry" ref={element} data-open={expanded}>
      <div className="qb-line" data-selected={selection.ids.includes(q.id)}>
        {selection.show && <Pick q={q} selection={selection} />}
        <button
          className="qb-hit"
          onClick={() => open(q)}
          title={expanded ? '收起题目' : q.stem}
          aria-label={expanded ? '收起题目' : undefined}
          aria-describedby={expanded ? target + '-stem' : undefined}
          aria-expanded={expanded}
          aria-controls={expanded ? target : undefined}
        >
          <ChevronRight aria-hidden size={14} className="qb-arrow" />
          <span className="qb-topic" id={target + '-stem'}>
            <Kind q={q} />
            <span className="qb-ln-stem">
              <strong>{q.stem}</strong>
              {!expanded && <code>{cue(q)}</code>}
            </span>
          </span>
        </button>
        <div className="qb-attributes">
          <span>{q.difficulty}</span>
          <span className={q.use === '测验专用' ? 'qb-exam' : ''}>{inUse ? '已使用' : usage}</span>
        </div>
        <div className="qb-line-tools">
          <Button
            variant="ghost"
            size={expanded ? 'sm' : 'icon-sm'}
            aria-label={expanded ? '编辑题目' : '编辑 ' + q.id}
            title={inUse ? '已使用，仅可查看' : '编辑题目'}
            disabled={inUse}
            onClick={() => edit(q)}
          >
            <Pencil />
            {expanded && '编辑题目'}
          </Button>
          {options(q)}
        </div>
      </div>
      {expanded && (
        <section
          id={target}
          className="qb-inline"
          aria-label={'题目详情 ' + q.id}
          data-code-choices={optionCount > 0}
          data-coding={q.k >= 7}
          style={optionCount ? { '--option-count': optionCount } : undefined}
        >
          <Question q={q} teacher />
          {inUse && <p className="qb-locked">已用于{q.refsIn.join('、')}，仅可查看</p>}
        </section>
      )}
    </article>
  )
}
export function Notebook({ rows, results, launch, ...actions }) {
  const groups = [...new Set(rows.map((q) => q.p))]
  return (
    <div className="qb-notebook">
      {groups.map((p) => (
        <section className="qb-section" key={p}>
          <header>
            <h3>{topicTitle(p)}</h3>
            <span>{results.filter((q) => q.p === p).length} 道</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => launch(p)}
              aria-label={'为' + points[p][0] + '出题'}
            >
              <Sparkles />
              补题
            </Button>
          </header>
          {rows
            .filter((q) => q.p === p)
            .map((q) => (
              <Line key={q.id} q={q} {...actions} />
            ))}
        </section>
      ))}
    </div>
  )
}

const axis = ['单选', '多选', '判断', '填空', '排序', '辨析', '构造', '程序填空', '改错', '程序设计']
export function Matrix({ matrix, filter, choose, launch, enter, finder, locate }) {
  const { summary, large, visible, page, matches } = matrix
  const dimension = summary ? '章节' : '知识点'
  return (
    <section className="qb-heat" id="qb-matrix">
      <header>
        <h3>
          <BookOpen />按{dimension}看题型
        </h3>
        <div>
          题量少 <i />
          <i />
          <i />
          <i /> 多
        </div>
      </header>
      {large && (
        <div className="qb-tools qb-matrix-tools">
          <div className="qb-search">
            <Search />
            <Input
              aria-label={'定位' + dimension}
              placeholder={'搜索' + dimension + '名称或编号'}
              value={finder.query}
              onChange={(e) => locate({ query: e.target.value })}
            />
            {finder.query && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={'清空' + dimension + '搜索'}
                onClick={() => locate({ query: '' })}
              >
                <X />
              </Button>
            )}
          </div>
          <SelectField
            aria-label="按题量筛选"
            value={finder.coverage}
            onValueChange={(coverage) => locate({ coverage })}
          >
            <option value="all">{'全部' + dimension}</option>
            <option value="empty">0 题</option>
            <option value="ready">有题目</option>
          </SelectField>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {matches.length} {summary ? '章' : '个知识点'}
          </span>
        </div>
      )}
      {!visible.length ? (
        <div className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
          没有匹配的{dimension}
          {large && (
            <Button size="sm" variant="ghost" onClick={() => locate({ query: '', coverage: 'all' })}>
              清除{dimension}筛选
            </Button>
          )}
        </div>
      ) : (
        <Table aria-label={'各' + dimension + '题型分布'}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <button onClick={() => choose('', '')}>{dimension}</button>
              </TableHead>
              {axis.map((name, k) => (
                <TableHead key={k} className={name.length > 2 ? 'qb-long-axis' : undefined}>
                  <button
                    aria-pressed={filter.kind === String(k)}
                    onClick={() => choose('', filter.kind === String(k) ? '' : String(k))}
                  >
                    {name}
                  </button>
                </TableHead>
              ))}
              <TableHead>合计</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map(({ id, title, counts, total }) => (
              <TableRow key={id}>
                <TableHead scope="row">
                  <button
                    title={title}
                    aria-label={summary ? '查看' + title + '的知识点' : title}
                    aria-pressed={summary ? undefined : filter.topic === String(id)}
                    onClick={() =>
                      summary ? enter(id) : choose(filter.topic === String(id) ? '' : String(id), '')
                    }
                  >
                    <span>{title}</span>
                    {summary && <ChevronRight aria-hidden size={14} />}
                  </button>
                </TableHead>
                {counts.map((n, k) => {
                  const selected = !summary && filter.topic === String(id) && filter.kind === String(k)
                  const label = (summary ? title : points[id][0]) + ' · ' + kinds[k]
                  const hint = n || summary ? label + ' · ' + n + ' 道' : '补题 · ' + label
                  return (
                    <TableCell key={k}>
                      <button
                        data-heat={n >= 5 ? 4 : n >= 3 ? 3 : n}
                        aria-pressed={summary ? undefined : selected}
                        aria-label={hint}
                        title={hint}
                        onClick={() => {
                          if (summary) enter(id, String(k))
                          else if (n) choose(selected ? '' : String(id), selected ? '' : String(k))
                          else launch(id, k)
                        }}
                      >
                        {n || summary ? n : <Plus aria-hidden size={13} />}
                      </button>
                    </TableCell>
                  )
                })}
                <TableCell>{total}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {matches.length > 10 && (
        <nav aria-label={dimension + '分页'}>
          <Pager
            page={page}
            size={finder.size}
            total={matches.length}
            onPage={(page) => locate({ page })}
            onSize={(size) => locate({ size })}
          />
        </nav>
      )}
    </section>
  )
}
