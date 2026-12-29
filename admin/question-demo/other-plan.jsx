import { useState } from 'react'
import { BookOpen, ChevronDown, ChevronRight, ListPlus, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { allowed, colors, kinds, pending, points } from '../../demos/question-studio/model.mjs'
import { bankChapter, sections } from './library.mjs'
import { selectTopics } from './bank-distribution.mjs'
import { BankDistribution, QuickPlan } from './bank-matrix'
import { update, useDemo } from './store'
import { resize } from './workflow.mjs'
import './bank.css'
import './other-plan.css'

const limit = 30
// Keep existing questions in their original positions. Reusing the slot IDs also
// keeps any individual instructions attached to their question during edits.
function distribute(w) {
  const planned = w.slots.filter((s) => !s.ready)
  planned.forEach((s, i) => {
    s.p = w.scope[i % w.scope.length]
  })
  w.targets = planned.map((s) => s.id)
}

function Scope({ w, slots, locked }) {
  const section = sections.find((s) => s.id === bankChapter(w.scope[0]))
  const single = w.id === 'single' || w.id === 'kp'
  const chapters = w.id === 'bank' ? sections : [section]
  const bank = w.id === 'bank'
  const [expanded, expand] = useState(() => [...new Set(w.scope.map(bankChapter))])
  const [notice, setNotice] = useState('')
  function choose(scope) {
    if (!scope.length) {
      setNotice('至少保留一个知识点。')
      return
    }
    setNotice('')
    update((db, t, work) => {
      if (bank) return selectTopics(work, scope)
      work.scope = scope
      work.slide = points[scope[0]][1]
      distribute(work)
    })
  }
  function toggleSelection(group) {
    const all = group.every((p) => w.scope.includes(p))
    choose(all ? w.scope.filter((p) => !group.includes(p)) : [...new Set([...w.scope, ...group])])
  }
  return (
    <aside className="bp-scope qb">
      <h3>
        <BookOpen size={16} />
        出题范围
        {!single && <small className="ml-auto">已选 {w.scope.length} 个知识点</small>}
      </h3>
      <nav aria-label="章节与知识点" className="qb-tree">
        {chapters.map((s) => {
          const opened = expanded.includes(s.id)
          const selectedTopics = s.topics.filter((p) => w.scope.includes(p))
          const active = selectedTopics.length > 0
          const entire = !single && selectedTopics.length === s.topics.length
          const total = slots.filter((slot) => s.topics.includes(slot.p)).length
          const toggle = () => expand(opened ? expanded.filter((id) => id !== s.id) : [...expanded, s.id])
          const selectChapter = () => {
            if (single) return toggle()
            if (!opened && !(bank && entire)) expand([...expanded, s.id])
            if (bank) toggleSelection(s.topics)
            else choose([...s.topics])
          }
          return (
            <div className="qb-branch" key={s.id}>
              <div className="qb-node" data-active={entire}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={(opened ? '收起' : '展开') + s.name}
                  aria-expanded={opened}
                  onClick={toggle}
                >
                  {opened ? <ChevronDown /> : <ChevronRight />}
                </Button>
                {bank && (
                  <Checkbox
                    aria-label={s.name + '整章'}
                    checked={entire ? true : active ? 'indeterminate' : false}
                    disabled={locked}
                    onCheckedChange={selectChapter}
                  />
                )}
                <button
                  type="button"
                  aria-pressed={entire}
                  title={single ? s.name : entire && bank ? '取消选择整章' : '选中整章'}
                  disabled={!single && locked}
                  onClick={selectChapter}
                >
                  <b>{String(s.id).padStart(2, '0')}</b>
                  {s.name}
                  {active && <span>{total} 道</span>}
                </button>
              </div>
              {opened && (
                <div className="qb-leaves">
                  {s.topics.map((p) => {
                    const name = points[p][0]
                    const selected = active && w.scope.includes(p)
                    const count = slots.filter((slot) => slot.p === p).length
                    return (
                      <div key={p} className="bp-leaf" data-active={selected && !entire}>
                        {!single && (
                          <Checkbox
                            aria-label={name}
                            checked={selected}
                            disabled={locked}
                            onCheckedChange={() => toggleSelection([p])}
                          />
                        )}
                        <button
                          type="button"
                          aria-pressed={bank ? selected : selected && !entire}
                          aria-label={name}
                          title={
                            bank
                              ? selected
                                ? '取消选择'
                                : '选择知识点'
                              : single
                                ? name
                                : '选择此知识点，勾选左侧方框可多选'
                          }
                          disabled={locked}
                          onClick={() => (bank ? toggleSelection([p]) : choose([p]))}
                        >
                          <span>{name}</span>
                          {selected && <small>{count} 道</small>}
                        </button>
                        {bank && (!selected || w.scope.length > 1) && (
                          <Button
                            variant="ghost"
                            className="bp-only"
                            size="xs"
                            aria-label={'只选' + name}
                            disabled={locked}
                            onClick={() => choose([p])}
                          >
                            只选
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </nav>
      {notice && (
        <p role="status" className="bp-alert">
          {notice}
        </p>
      )}
      {w.id === 'single' && (
        <div className="bp-slide">
          <strong>插在第 {w.slide} 页后</strong>
          <p>{points[w.scope[0]][2]}</p>
        </div>
      )}
    </aside>
  )
}

function Count({ kind, count, change, remove, disabled }) {
  const [blank, setBlank] = useState(false)
  const name = kinds[kind]
  return (
    <div className="bp-kind">
      <i style={{ background: colors[kind] }} />
      <span>{name}</span>
      <div className="bp-counter">
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={disabled || !count}
          aria-label={'减少' + name}
          onClick={() => change(count - 1)}
        >
          <Minus />
        </Button>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={limit}
          step={1}
          disabled={disabled}
          aria-label={name + '数量'}
          value={blank && count === 0 ? '' : count}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setBlank(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          onChange={(e) => {
            setBlank(e.target.value === '')
            change(Number(e.target.value))
          }}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={disabled || count >= limit}
          aria-label={'增加' + name}
          onClick={() => change(count + 1)}
        >
          <Plus />
        </Button>
      </div>
      <Button
        size="icon-sm"
        variant="ghost"
        className="text-muted-foreground"
        disabled={disabled}
        aria-label={'移除' + name}
        onClick={remove}
      >
        <X />
      </Button>
    </div>
  )
}

export function OtherPlan() {
  const { w, t } = useDemo()
  const locked = !!(t.running || t.trial || pending(t).length || t.alternative || t.recent.length)
  const slots = w.slots.filter((s) => !s.ready)
  const valid = allowed(w.id, w.use)
  return (
    <div className="bp-layout">
      <Scope w={w} slots={slots} locked={locked} />
      {w.id === 'bank' ? (
        <BankDistribution work={w} valid={valid} locked={locked} />
      ) : (
        <TypeList slots={slots} valid={valid} locked={locked} />
      )}
    </div>
  )
}

function TypeList({ slots, valid, locked }) {
  const counts = kinds.map((_, k) => slots.filter((s) => s.k === k).length)
  const [start] = useState(counts)
  const [zeros, setZeros] = useState([])
  const [notice, setNotice] = useState('')
  const chosen = valid.filter((k) => counts[k] || zeros.includes(k))
  const available = valid.filter((k) => !chosen.includes(k))
  function apply(amounts) {
    setNotice('')
    setZeros([])
    update((db, t, work) => {
      for (const k of valid) resize(work, k, amounts[k] ?? 0)
      distribute(work)
    })
  }
  function adjust(k, amount, remove = false) {
    const value = Math.max(0, Math.min(limit, Math.floor(amount)))
    setNotice(amount === value ? '' : `${kinds[k]}可填 0 至 ${limit} 的整数，已调整为 ${value} 道。`)
    setZeros((list) => (!remove && !value ? [...new Set([...list, k])] : list.filter((i) => i !== k)))
    update((db, t, work) => {
      resize(work, k, value)
      distribute(work)
    })
  }
  return (
    <section className="bp-setup">
      <div className="bp-line bp-heading">
        <h3>题型与数量</h3>
        <span role="status" className="bp-total">
          共 <strong>{slots.length}</strong> 道
        </span>
        <div className="ml-auto">
          <QuickPlan locked={locked} valid={valid} totals={counts} apply={apply} />
        </div>
      </div>
      <div className="bp-mix" aria-hidden="true">
        {chosen
          .filter((k) => counts[k])
          .map((k) => (
            <span
              key={k}
              title={`${kinds[k]} ${counts[k]} 道`}
              style={{ flex: counts[k], background: colors[k] }}
            />
          ))}
      </div>
      {locked && <p className="bp-tip">本次出题已开始，范围和题量已锁定。</p>}
      {notice && (
        <p role="status" className="bp-alert">
          {notice}
        </p>
      )}
      <div className="bp-workspace">
        <div>
          <div className="bp-line bp-kind-head">
            <span>已选题型</span>
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto"
              disabled={locked || !chosen.length}
              onClick={() => apply([])}
            >
              清空
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={locked || (!zeros.length && counts.every((n, k) => n === start[k]))}
              onClick={() => apply(start)}
            >
              <RotateCcw />
              重置
            </Button>
          </div>
          {chosen.map((k) => (
            <Count
              key={k}
              kind={k}
              count={counts[k]}
              disabled={locked}
              change={(n) => adjust(k, n)}
              remove={() => adjust(k, 0, true)}
            />
          ))}
          {!chosen.length ? (
            <div className="bp-empty">
              <ListPlus size={22} />
              添加题型，或使用「快速配题」
            </div>
          ) : (
            !slots.length && <p className="bp-tip">至少设置 1 道题后可继续。</p>
          )}
        </div>
        <div className="bp-add">
          <div className="bp-line bp-kind-head">添加题型</div>
          {available.map((k) => (
            <Button
              key={k}
              size="sm"
              variant="ghost"
              disabled={locked}
              aria-label={'添加' + kinds[k]}
              onClick={() => adjust(k, 1)}
            >
              <i style={{ background: colors[k] }} />
              {kinds[k]}
              <Plus className="ml-auto" />
            </Button>
          ))}
          {!available.length && <p className="bp-tip">已选全部题型</p>}
        </div>
      </div>
    </section>
  )
}
