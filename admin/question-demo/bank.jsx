import { useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Ellipsis,
  FileQuestion,
  Grid3X3,
  ListChecks,
  ListTree,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { SelectField } from '@/components/select-field'
import { Input } from '@/components/ui/input'
import { Dialog, DialogTitle, DialogContent, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Tree, Notebook, Matrix } from './bank-layouts'
import { ImportCodingDialog } from '@/features/questions/import-coding-dialog'
import { XuexitongDialog } from '@/features/assessments/xuexitong-dialog'
import { points, kinds } from '../../demos/question-studio/model.mjs'
import { useDemo, read, update, resetDemo, notify } from './store'
import { launchOther } from './workflow.mjs'
import {
  sections,
  bankChapter,
  emptyFilter,
  topics,
  distribution,
  matrixStart,
  filterBank,
  editLibrary,
  isPracticeOnly,
  libraryRows,
} from './library.mjs'
import { Pager } from './question'
import { BankEdit } from './bank-edit'
import './bank.css'

const labels = { level: '难度', use: '用途', origin: '来源', used: '使用情况' }
const lists = {
  level: ['基础', '适中', '挑战'],
  use: ['通用', '仅练习', '测验专用', '可用于练习'],
  origin: ['AI 生成', '手动创建', '导入', '示例'],
  used: [
    ['yes', '已使用'],
    ['no', '未使用'],
  ],
}
function Select({ label, options, value, onChange }) {
  return (
    <SelectField
      aria-label={label}
      value={value || 'all'}
      onValueChange={(v) => onChange(v === 'all' ? '' : v)}
    >
      <option value="all">{'全部' + label}</option>
      {options.map((o) => {
        const [key, text] = Array.isArray(o) ? o : [o, o]
        return (
          <option key={key} value={String(key)}>
            {text}
          </option>
        )
      })}
    </SelectField>
  )
}
function Confirm({ action, cancel, accept }) {
  const reset = action.type === 'reset',
    blank = action.blank
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent className="qb-dialog sm:max-w-[420px]">
        <DialogTitle>
          {reset
            ? blank
              ? '从空题库重新开始？'
              : '恢复 12 道示例题？'
            : '删除选中的 ' + action.ids.length + ' 道题？'}
        </DialogTitle>
        <DialogDescription>
          {reset
            ? '清除本地演示中的题目、练习、测验和出题记录。保留课件、讲稿和命题模板。仅影响当前浏览器。'
            : '删除后无法恢复。仅影响本地演示题库。'}
        </DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={cancel}>
            取消
          </Button>
          <Button variant="destructive" onClick={accept}>
            {reset ? (blank ? '清空演示数据' : '恢复示例') : '确认删除'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
export function DemoBank({ courseId, routeSearch }) {
  const { db } = useDemo()
  const query = new URLSearchParams(routeSearch ?? location.search)
  const [expanded, expand] = useState(query.get('view') === 'matrix')
  const [filter, setFilter] = useState(() => {
    const point = topics.map(String).includes(query.get('point')) ? query.get('point') : ''
    const requested = query.get('chapter')
    const target = db.bank.find((q) => q.id === query.get('question'))
    const home = target?.p
    const chapter =
      home || point
        ? String(bankChapter(home || point))
        : requested === 'all'
          ? ''
          : sections.some((s) => String(s.id) === requested)
            ? requested
            : '5'
    const kind = query.get('kind')
    return {
      ...emptyFilter,
      chapter,
      topic: home && Number(point) !== home ? '' : point,
      kind:
        (kind === 'python' && (!target || target.k >= 7)) ||
        kinds.some((_, i) => String(i) === kind && (!target || target.k === i))
          ? kind
          : '',
    }
  })
  const [managing, manage] = useState(false)
  const [page, setPage] = useState(0)
  const [selected, choose] = useState([])
  const [focus, setFocus] = useState(query.get('question'))
  const [more, setMore] = useState(false)
  const [finder, setFinder] = useState(matrixStart)
  const [modal, setModal] = useState(null)
  const all = libraryRows(db)
  const locating = Boolean(finder.query.trim() || finder.coverage !== 'all')
  // The panel also needs its data during collapse. Reuse its base rows for the list.
  const scope = filterBank(all, { ...filter, kind: '', topic: '' })
  const matrix = distribution(scope, filter, finder)
  const narrowed = matrix.large && locating
  const visibleIds = narrowed ? new Set(matrix.matches.map((row) => row.id)) : null
  const located = visibleIds
    ? scope.filter((q) => visibleIds.has(matrix.summary ? bankChapter(q.p) : q.p))
    : scope
  const results =
    filter.kind || filter.topic
      ? filterBank(located, { ...emptyFilter, kind: filter.kind, topic: filter.topic })
      : located
  results.sort((a, b) => a.p - b.p)
  const chapter = sections.find((s) => String(s.id) === filter.chapter)
  const scopeTitle = filter.topic
    ? points[filter.topic][0]
    : narrowed
      ? matrix.summary
        ? '筛选出的章节'
        : '筛选出的知识点'
      : chapter?.name || '全部章节'
  const chapterRows = all.filter((q) => !chapter || bankChapter(q.p) === chapter.id)
  const total = results.length
  const activeIndex = results.findIndex((q) => q.id === focus)
  const currentPage =
    activeIndex >= 0 ? Math.floor(activeIndex / 10) : Math.min(page, Math.max(0, Math.ceil(total / 10) - 1))
  const rows = results.slice(currentPage * 10, currentPage * 10 + 10)
  const selectable = rows.filter((q) => !q.refsIn.length)
  const marked = results.filter((q) => !q.refsIn.length && selected.includes(q.id))
  const checked = selectable.filter((q) => selected.includes(q.id)).length
  const filtered = narrowed || Object.entries(filter).some(([k, v]) => k !== 'chapter' && !!v)
  const extras = Object.keys(labels).filter((key) => filter[key])
  const close = () => setModal(null)
  function saveLocation(scope, id, showMatrix = expanded) {
    const url = new URL(location.href)
    const params = url.searchParams
    for (const key of ['view', 'point', 'kind', 'question', 'status', 'tab']) params.delete(key)
    if (showMatrix) params.set('view', 'matrix')
    params.set('chapter', scope.chapter || 'all')
    if (scope.topic) params.set('point', scope.topic)
    if (scope.kind) params.set('kind', scope.kind)
    if (id) params.set('question', id)
    history.replaceState(history.state, '', url)
  }
  function go(n) {
    setPage(n)
    setFocus(null)
    if (focus) saveLocation(filter, null)
  }
  function toggleMatrix(open) {
    expand(open)
    saveLocation(filter, focus, open)
  }
  function change(diff) {
    const next = { ...filter, ...diff }
    if (next.chapter !== filter.chapter) setFinder(matrixStart)
    setFilter(next)
    if (focus || next.topic !== filter.topic || next.chapter !== filter.chapter || next.kind !== filter.kind)
      saveLocation(next, null)
    choose([])
    setFocus(null)
    setPage(0)
  }
  function resetScope(diff = {}) {
    setFinder(matrixStart)
    const next = { ...emptyFilter, chapter: filter.chapter, ...diff }
    change(next)
    return next
  }
  function onScope(id, p) {
    // Picking a new branch also clears any locator left in the collapsed matrix.
    setFinder(matrixStart)
    change({
      chapter: String(id),
      topic: p ? String(p) : '',
      ...(String(id) !== filter.chapter ? { kind: '' } : {}),
    })
  }
  function launch(
    point = Number(filter.topic) || null,
    k = filter.kind === 'python' ? 9 : filter.kind !== '' ? Number(filter.kind) : null,
  ) {
    update((d) => launchOther(d, 'bank', point, { chapter: chapter?.id, kind: k, use: filter.use }))
  }
  function open(q) {
    const id = focus === q.id ? null : q.id
    setPage(currentPage)
    setFocus(id)
    saveLocation(filter, id)
  }
  function edit(q) {
    setModal({ type: 'edit', q })
  }
  function afterSave(id, p) {
    const sameScope =
      modal.q?.p === p &&
      filterBank(
        libraryRows(read()).filter((q) => q.id === id),
        filter,
      ).length
    const scope = sameScope ? filter : resetScope({ chapter: String(bankChapter(p)), topic: String(p) })
    setFocus(id)
    saveLocation(scope, id)
    close()
    notify(modal.q ? '题目已更新' : '已加入题库')
  }
  function mutate(ids, mode) {
    let ok
    update((d) => {
      ok = editLibrary(d, ids, mode)
    })
    if (!ok) return notify('题目已被使用，或不支持此用途。', 'error')
    choose([])
    if (mode === 'delete' && ids.includes(focus)) go(currentPage)
    notify(mode === 'delete' ? '已删除 ' + ids.length + ' 道题' : '已将 ' + ids.length + ' 道题设为' + mode)
  }
  function confirm() {
    if (modal.type === 'reset') {
      resetDemo(modal.blank)
      resetScope({ chapter: '5' })
      manage(false)
      notify(modal.blank ? '演示题库和出题记录已清空' : '已恢复 12 道示例题')
    } else mutate(modal.ids, 'delete')
    close()
  }
  function toggle(ids, on) {
    choose(on ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id)))
  }
  function options(q) {
    const action = q.use === '通用' ? '测验专用' : '通用'
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" title="更多操作" aria-label={'更多操作 ' + q.id} />}
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="qb-menu">
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              {q.id} · {q.source} · {q.refsIn.length ? '已使用' : '未使用'}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              resetScope({ chapter: String(bankChapter(q.p)), topic: String(q.p) })
            }}
          >
            <ListTree />
            同知识点题目
          </DropdownMenuItem>
          {!isPracticeOnly(q) && (
            <DropdownMenuItem disabled={!!q.refsIn.length} onClick={() => mutate([q.id], action)}>
              <ArrowLeftRight />
              设为{action}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!!q.refsIn.length}
            variant="destructive"
            onClick={() => setModal({ type: 'delete', ids: [q.id] })}
          >
            <Trash2 />
            删除题目
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }
  const filterBar = (
    <div className="qb-filter-block">
      <div className="qb-tools">
        <div className="qb-search">
          <Search />
          <Input
            aria-label="搜索题库"
            placeholder="搜索题干、代码或知识点"
            value={filter.q}
            onChange={(e) => change({ q: e.target.value })}
          />
          {filter.q && (
            <Button variant="ghost" size="icon-xs" aria-label="清空搜索" onClick={() => change({ q: '' })}>
              <X />
            </Button>
          )}
        </div>
        <Select
          label="题型"
          options={[['python', '全部编程题'], ...kinds.map((name, i) => [i, name])]}
          value={filter.kind}
          onChange={(kind) => change({ kind })}
        />
        <Button
          variant={more || extras.length ? 'secondary' : 'outline'}
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          <SlidersHorizontal />
          筛选{extras.length ? ' · ' + extras.length : ''}
          {more ? <ChevronUp /> : <ChevronDown />}
        </Button>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => resetScope()}>
            重置
          </Button>
        )}
        <Button
          variant={managing ? 'secondary' : 'ghost'}
          aria-pressed={managing}
          className="ml-auto"
          onClick={() => {
            manage(!managing)
            choose([])
          }}
        >
          <ListChecks />
          {managing ? '完成' : '批量操作'}
        </Button>
      </div>
      {more && (
        <div className="qb-tools qb-extra">
          {Object.entries(labels).map(([key, label]) => (
            <Select
              key={key}
              label={label}
              options={lists[key]}
              value={filter[key]}
              onChange={(v) => change({ [key]: v })}
            />
          ))}
        </div>
      )}
    </div>
  )
  const batch = managing && total > 0 && (
    <div className="qb-tools qb-selected">
      <Checkbox
        aria-label="选择本页可编辑题目"
        checked={checked > 0 && checked === selectable.length}
        disabled={!selectable.length}
        indeterminate={!!checked && checked < selectable.length}
        onCheckedChange={(on) =>
          toggle(
            selectable.map((q) => q.id),
            on,
          )
        }
      />
      <b>{marked.length ? '已选 ' + marked.length + ' 道' : '选择本页'}</b>
      {marked.length > 0 && (
        <>
          <Button size="sm" variant="ghost" onClick={() => choose([])}>
            取消选择
          </Button>
          {marked.length < results.filter((q) => !q.refsIn.length).length && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => choose(results.filter((q) => !q.refsIn.length).map((q) => q.id))}
            >
              选中所有可编辑题
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={marked.some(isPracticeOnly)}
              onClick={() =>
                mutate(
                  marked.map((q) => q.id),
                  '测验专用',
                )
              }
            >
              设为测验专用
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                mutate(
                  marked.map((q) => q.id),
                  '通用',
                )
              }
            >
              设为通用
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="text-destructive"
              onClick={() => setModal({ type: 'delete', ids: marked.map((q) => q.id) })}
            >
              <Trash2 />
              删除
            </Button>
          </div>
        </>
      )}
    </div>
  )
  const actions = { rows, options, edit, open, focus, selection: { show: managing, ids: selected, toggle } }
  const subhead = (
    <div className="qb-context">
      <h2>{scopeTitle}</h2>
      {filter.kind !== '' && <b>{filter.kind === 'python' ? '编程题' : kinds[Number(filter.kind)]}</b>}
      <span>{total} 道题</span>
      <CollapsibleTrigger
        render={<Button size="sm" variant={expanded ? 'secondary' : 'ghost'} className="ml-auto" />}
      >
        <Grid3X3 />
        题型分布
        <ChevronDown className="qb-fold-icon" />
      </CollapsibleTrigger>
    </div>
  )
  const empty = (
    <div className="qb-empty">
      <FileQuestion />
      <h3>
        {!all.length ? '题库还是空的' : !chapterRows.length ? '这一章还没有题目' : '没有符合条件的题目'}
      </h3>
      <div className="flex gap-2">
        {filtered ? (
          <Button variant="outline" onClick={() => resetScope()}>
            清除筛选
          </Button>
        ) : (
          <Button variant="outline" onClick={() => edit(null)}>
            <Plus />
            自己出题
          </Button>
        )}
        {(!narrowed || filter.topic) && (
          <Button onClick={() => launch()}>
            <Sparkles />为{scopeTitle}出题
          </Button>
        )}
      </div>
    </div>
  )
  return (
    <div className="qb">
      <PageHeader title="智能题库">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" title="导入编程题、学习通导出与演示数据" />}>
            <ArrowLeftRight />
            导入与导出
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="qb-menu">
            <DropdownMenuItem onClick={() => setModal({ type: 'import' })}>
              <Upload />
              导入编程题
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setModal({ type: 'export' })}>
              <Download />
              学习通预检与导出
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>演示数据</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => setModal({ type: 'reset', blank: false })}>
                <Database />
                恢复 12 道示例题
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setModal({ type: 'reset', blank: true })}>
                <Trash2 />
                从空题库开始
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" onClick={() => edit(null)}>
          <Plus />
          新建题目
        </Button>
        <Button onClick={() => launch()}>
          <Sparkles />
          AI 智能出题
        </Button>
      </PageHeader>
      <div className="qb-layout">
        <Tree
          key={filter.chapter}
          chapter={filter.chapter}
          topic={filter.topic}
          rows={all}
          onScope={onScope}
        />
        <section className="qb-body">
          <Collapsible open={expanded} onOpenChange={toggleMatrix}>
            {subhead}
            <CollapsibleContent className="qb-matrix-panel">
              <Matrix
                matrix={matrix}
                filter={filter}
                finder={finder}
                locate={(diff) => {
                  setFinder({ ...finder, page: 1, ...diff })
                  change({ topic: '' })
                }}
                enter={(id, kind = '') => change({ chapter: String(id), topic: '', kind })}
                choose={(topic, kind) => {
                  if (kind !== filter.kind && finder.coverage !== 'all')
                    setFinder({ ...finder, coverage: 'all' })
                  change({ topic, kind })
                }}
                launch={(p, k) => {
                  resetScope({ topic: String(p), kind: String(k) })
                  launch(p, k)
                }}
              />
            </CollapsibleContent>
          </Collapsible>
          {filterBar}
          {batch}
          {expanded && matrix.matches.length === 0 ? null : !total ? (
            empty
          ) : (
            <Notebook {...actions} results={results} launch={launch} />
          )}
          <Pager page={currentPage} set={go} count={total} />
        </section>
      </div>
      {modal?.type === 'edit' && (
        <BankEdit
          q={modal.q}
          point={Number(filter.topic) || chapter?.topics[0] || 50}
          close={close}
          saved={afterSave}
        />
      )}
      {modal?.type === 'import' && (
        <ImportCodingDialog
          open
          courseId={courseId}
          chapters={sections.map((s) => ({ id: s.id, title: s.name, order_index: s.id }))}
          onOpenChange={(open) => !open && close()}
          onImported={() => {
            resetScope({ chapter: '' })
          }}
        />
      )}
      {modal?.type === 'export' && (
        <XuexitongDialog open courseId={courseId} onOpenChange={(open) => !open && close()} />
      )}
      {['delete', 'reset'].includes(modal?.type) && (
        <Confirm action={modal} cancel={close} accept={confirm} />
      )}
    </div>
  )
}
