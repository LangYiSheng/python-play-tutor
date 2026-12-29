import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Presentation } from 'lucide-react'
import { useAuthoringFlow } from '@/features/assessments/authoring-flow'
import { Button } from '@/components/ui/button'
import { batches, dropBatch } from '../../demos/question-studio/tasks.mjs'
import { points } from '../../demos/question-studio/model.mjs'
import { useDemo, update, notify, stash } from './store'
import { resume } from './workflow.mjs'
import { approveDeck } from './queue.mjs'
import { itemsFor } from './inbox-items.mjs'
import { InboxList } from './inbox-list'
import { Question } from './question'

export function showJob(t) {
  update((db) => {
    stash(db)
    resume(db, t.origin, t.mode ? t.batch : null)
  })
}

export function InboxPane({ tab, close }) {
  const { db } = useDemo()
  const { requestedDeck, requestDeck } = useAuthoringFlow()
  const [deckId, open] = useState(null)
  const [history, view] = useState(null)
  const [removing, ask] = useState(null)
  const list = useRef(null)
  const position = useRef(null)
  const items = itemsFor(db, tab)
  const deck = tab === 'review' && db.scripts.find((d) => d.id === deckId)
  const receipt = items.find((item) => item.key === history)
  const detail = !!(deck || receipt)

  useEffect(() => {
    if (tab === 'review' && requestedDeck != null) {
      open(requestedDeck)
      requestDeck(null)
    }
  }, [tab, requestedDeck, requestDeck])

  useLayoutEffect(() => {
    const scroller = list.current.parentElement
    if (detail) scroller.scrollTop = 0
    else if (position.current != null) {
      scroller.scrollTop = position.current
      position.current = null
    }
  }, [detail])

  function enter(item) {
    if (item.deck || item.group === 'done') position.current = list.current.parentElement.scrollTop
    ask(null)
    if (item.deck) return open(item.deck.id)
    if (item.group === 'done') return view(item.key)
    close()
    showJob(item.task)
  }
  function discard(item) {
    update((d) => {
      const target = batches(d).find((t) => t.batch === item.task.batch && t.origin === item.task.origin)
      if (target?.mode) dropBatch(d, target)
    })
    ask(null)
  }

  return (
    <div ref={list} className="wi-pane">
      <div hidden={detail} className="wi-list">
        <InboxList items={items} tab={tab} actions={{ enter, discard, removing, ask }} />
      </div>
      {deck && <DeckReview deck={deck} back={() => open(null)} />}
      {receipt && <Receipt item={receipt} bank={db.bank} back={() => view(null)} />}
    </div>
  )
}

function Receipt({ item, bank, back }) {
  const [index, select] = useState(0)
  const ids = item.task.recent
  const question = bank.find((q) => q.id === ids[index])
  return (
    <section className="wi-detail">
      <Button size="sm" variant="ghost" onClick={back}>
        <ArrowLeft />
        返回后台任务
      </Button>
      <h3>{item.title}</h3>
      <p className="wf-meta">{item.summary}</p>
      <div className="wi-receipt">
        <div className="wi-receipt-bar">
          <b>第 {index + 1} 题</b>
          {ids.length > 1 && (
            <div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="上一题"
                title="上一题"
                disabled={!index}
                onClick={() => select(index - 1)}
              >
                <ChevronLeft />
              </Button>
              <span>
                {index + 1} / {ids.length}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="下一题"
                title="下一题"
                disabled={index + 1 >= ids.length}
                onClick={() => select(index + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </div>
        <div key={index} className="wi-receipt-body">
          {question ? <Question q={question} /> : <p className="wf-meta">这道题已从题库删除。</p>}
        </div>
      </div>
    </section>
  )
}

export function Scripts({ deck }) {
  return (
    <div className="wf-scripts">
      {deck.pages.map((page) => (
        <label key={page.page} className="wf-field">
          <span>
            <span className="wf-status">第 {page.page} 页</span> {points[page.p][0]}
          </span>
          <textarea
            rows={3}
            readOnly={deck.approved}
            maxLength={1200}
            value={page.text}
            onChange={(e) =>
              update((db) => {
                const d = db.scripts.find((d) => d.id === deck.id)
                if (!d.approved)
                  Object.assign(
                    d.pages.find((x) => x.p === page.p),
                    { text: e.target.value, status: 'draft', edited: true },
                  )
              })
            }
          />
        </label>
      ))}
    </div>
  )
}
function DeckReview({ deck, back }) {
  const [confirm, set] = useState(false)
  const valid = deck.pages.length && deck.pages.every((p) => p.text.trim())
  function approve() {
    if (!confirm) return set(true)
    let done
    update((d) => {
      done = approveDeck(d, deck.id)
    })
    if (!done) return notify('请核对讲稿后再试', 'error')
    notify('已通过整份课件讲稿')
    back()
  }
  return (
    <section className="wi-detail">
      <Button variant="ghost" size="sm" onClick={back}>
        <ArrowLeft />
        返回待审核
      </Button>
      <h3>
        <Presentation size={18} />
        {deck.title}
      </h3>
      <p className="wf-meta">{deck.pages.length} 页讲稿 · 修改自动暂存</p>
      <Scripts deck={deck} />
      <footer>
        {!valid ? (
          <span className="text-destructive">请补齐空白讲稿</span>
        ) : confirm ? (
          <span>确认通过全部 {deck.pages.length} 页讲稿？</span>
        ) : null}
        <Button
          size="sm"
          className="ml-auto"
          variant="outline"
          onClick={() => (confirm ? set(false) : back())}
        >
          {confirm ? '取消' : '暂存退出'}
        </Button>
        <Button size="sm" disabled={!valid} onClick={approve}>
          <Check />
          {confirm ? '确认通过' : '整份通过'}
        </Button>
      </footer>
    </section>
  )
}
