import { useState } from 'react'
import { Check, ChevronDown, Equal, ListPlus, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { MatrixQuantity } from '@/features/assessments/matrix-quantity'
import { kinds, colors, points } from '../../demos/question-studio/model.mjs'
import { topicNumber } from './library.mjs'
import { changeAmount, kindLimit, programmingLimit, spread, summarize } from './bank-distribution.mjs'
import { update } from './store'

const presets = [
  { name: '随堂小测', amounts: [2, 1, 1] },
  { name: '基础巩固', amounts: [4, 2, 2, 2] },
  { name: '综合应用', amounts: [3, 2, 1, 2, 2, 1, 1] },
  { name: '编程练习', amounts: [0, 0, 0, 0, 0, 0, 0, 2, 2, 2] },
]

const sum = (values) => values.reduce((a, b) => a + b, 0)
const typeName = (k) => (
  <span className="dp-pill">
    <i className="dp-dot" style={{ background: colors[k] }} />
    {kinds[k]}
  </span>
)

function Total({ k, n, max, adjust, locked }) {
  const [editing, setEditing] = useState(null)
  const name = kinds[k]
  return (
    <div className="bp-column-count">
      <Button
        variant="ghost"
        size="icon-xs"
        disabled={locked || !n}
        aria-label={'减少' + name}
        onClick={() => adjust(k, n - 1)}
      >
        <Minus />
      </Button>
      <input
        type="number"
        min="0"
        max={max}
        inputMode="numeric"
        aria-label={name + '数量'}
        disabled={locked}
        value={editing ?? n}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const value = e.currentTarget.value
          setEditing(value === '' ? '' : null)
          if (value !== '') adjust(k, Number(value))
        }}
        onBlur={() => {
          if (editing === '') adjust(k, 0)
          setEditing(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') {
            e.stopPropagation()
            setEditing(null)
          }
        }}
      />
      <Button
        variant="ghost"
        size="icon-xs"
        disabled={locked || n >= max}
        aria-label={'增加' + name}
        onClick={() => adjust(k, n + 1)}
      >
        <Plus />
      </Button>
    </div>
  )
}

export function QuickPlan({ locked, valid, totals, apply }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={locked} render={<Button variant="outline" size="sm" />}>
        快速配题
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {presets
          .filter((p) => p.amounts.every((n, k) => !n || valid.includes(k)))
          .map((p) => (
            <DropdownMenuItem className="gap-2 px-3 py-2" key={p.name} onClick={() => apply(p.amounts)}>
              {totals && valid.every((k) => totals[k] === (p.amounts[k] ?? 0)) ? (
                <Check />
              ) : (
                <span className="size-4" />
              )}
              {p.name}
              <span className="ml-auto text-xs text-muted-foreground">{sum(p.amounts)} 道</span>
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function BankDistribution({ work, valid, locked }) {
  const { totals, rows, coding } = summarize(work.slots)
  const [initial] = useState(() => ({
    scope: work.scope,
    slots: work.slots,
    customDistribution: work.customDistribution,
    title: work.title,
    slide: work.slide,
    targets: work.targets,
  }))
  const [keep, setKeep] = useState([])
  const [notice, warn] = useState('')
  const chosen = valid.filter((k) => totals[k] || keep.includes(k))
  const available = valid.filter((k) => !chosen.includes(k))
  const full = coding >= programmingLimit
  const left = (k) => Math.min(kindLimit - totals[k], k >= 7 ? programmingLimit - coding : Infinity)
  function adjust(k, n, p, remove = false) {
    const value = p == null ? totals[k] : (rows.get(p)?.[k] ?? 0)
    const max = value + left(k)
    const count = Math.min(max, Math.max(0, Math.floor(n)))
    warn(count === n ? '' : `${kinds[k]}可填 0 至 ${max} 的整数，已调整为 ${count} 道。`)
    setKeep((prev) => (!remove && !count ? [...new Set([...prev, k])] : prev.filter((i) => i !== k)))
    update((db, t, w) => changeAmount(w, k, count, p))
  }
  function apply(amounts) {
    warn('')
    setKeep([])
    update((db, t, w) => spread(w, amounts))
  }
  function reset() {
    warn('')
    setKeep([])
    update((db, t, w) => Object.assign(w, structuredClone(initial)))
  }
  const empty = work.scope.filter((p) => !rows.has(p)).length
  return (
    <section className="bp-setup bp-bank dp-plan">
      <header className="bp-heading bp-line">
        <h3>题型分布</h3>
        <span role="status" className="bp-total">
          共 <strong>{sum(totals)}</strong> 道
        </span>
        {chosen.length > 0 && work.scope.length > 1 && (
          <small>{work.customDistribution ? '已手动分配' : '按知识点均分'}</small>
        )}
        {chosen.length > 0 && empty > 0 && (
          <span className="text-xs text-amber-700 dark:text-amber-400">{empty} 个知识点还没配题</span>
        )}
        <div className="ml-auto bp-line">
          {work.customDistribution && work.scope.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={locked}
              onClick={() => apply(totals)}
              title="保留各题型总数，按所选知识点重新分配"
            >
              <Equal />
              重新均分
            </Button>
          )}
          <QuickPlan
            locked={locked}
            valid={valid}
            totals={work.customDistribution ? null : totals}
            apply={apply}
          />
        </div>
      </header>
      {locked && <p className="bp-tip">本次出题已开始，范围和题量已锁定。</p>}
      {chosen.length ? (
        <div className="bp-matrix" style={{ maxWidth: 215 + chosen.length * 185 }}>
          <Table aria-label="各知识点出题数量" style={{ minWidth: 215 + chosen.length * 78 }}>
            <TableHeader>
              <TableRow>
                <TableHead>知识点</TableHead>
                {chosen.map((k) => (
                  <TableHead key={k}>
                    <span className="bp-type">
                      {typeName(k)}
                      <button
                        type="button"
                        className="bp-remove"
                        title={'移除' + kinds[k]}
                        aria-label={'移除' + kinds[k]}
                        disabled={locked}
                        onClick={() => adjust(k, 0, null, true)}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  </TableHead>
                ))}
                <TableHead>合计</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {work.scope.map((p) => {
                const amounts = rows.get(p) ?? []
                return (
                  <TableRow key={p}>
                    <TableHead scope="row">
                      <span className="bp-index">{topicNumber(p)}</span>
                      {points[p][0]}
                    </TableHead>
                    {chosen.map((k) => {
                      const n = amounts[k] || 0
                      return (
                        <TableCell key={k}>
                          <MatrixQuantity
                            name={points[p][0] + ' ' + kinds[k]}
                            value={n}
                            min={0}
                            max={n + left(k)}
                            color={colors[k]}
                            locked={locked}
                            onChange={(v) => adjust(k, v, p)}
                          />
                        </TableCell>
                      )
                    })}
                    <TableCell>
                      <b className={!amounts.length ? 'text-muted-foreground' : ''}>{sum(amounts)}</b>
                    </TableCell>
                  </TableRow>
                )
              })}
              <TableRow className="bp-sums">
                <TableHead scope="row">题型总数</TableHead>
                {chosen.map((k) => (
                  <TableCell key={k}>
                    <Total k={k} n={totals[k]} locked={locked} max={totals[k] + left(k)} adjust={adjust} />
                  </TableCell>
                ))}
                <TableCell>
                  <strong>{sum(totals)}</strong>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="bp-empty">
          <ListPlus />
          添加题型，或使用「快速配题」
        </div>
      )}
      <div className="bp-line bp-actions">
        <Button
          variant="ghost"
          size="xs"
          disabled={locked || !chosen.length}
          className="ml-auto"
          onClick={() => apply([])}
        >
          清空
        </Button>
        <Button variant="ghost" size="xs" disabled={locked} onClick={reset}>
          <RotateCcw />
          重置
        </Button>
      </div>
      {notice && (
        <p role="status" className="bp-alert">
          {notice}
        </p>
      )}
      {available.length > 0 && (
        <div className="bp-add-types bp-line">
          <small>添加题型</small>
          {available.map((k) => (
            <Button
              key={k}
              variant="outline"
              size="sm"
              disabled={locked || (k >= 7 && full)}
              aria-label={'添加' + kinds[k]}
              onClick={() => adjust(k, 1)}
            >
              <Plus />
              {kinds[k]}
            </Button>
          ))}
        </div>
      )}
      {full && <p className="bp-tip">一次最多生成 {programmingLimit} 道编程题。</p>}
    </section>
  )
}
