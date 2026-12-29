import { useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Files,
  History,
  LoaderCircle,
  Presentation,
  TriangleAlert,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Pager } from './question'

const groups = {
  review: ['命题批次', ClipboardList],
  deck: ['课件讲稿', Presentation],
  running: ['正在生成', LoaderCircle],
  task: ['出题任务', Files],
  done: ['已入库', History],
}

function Summary({ item }) {
  return (
    <div className="wi-summary">
      <h4>{item.title}</h4>
      <div className="wi-info">
        {item.summary && <span>{item.summary}</span>}
        {item.status && <span>{item.status}</span>}
        {!!item.risk && (
          <span className="wi-risk">
            <TriangleAlert size={13} />
            {item.risk} 题需复核
          </span>
        )}
      </div>
      {item.progress && (
        <progress
          aria-label={item.title + ' 生成进度'}
          max={item.progress.ids.length}
          value={item.progress.i}
        />
      )}
    </div>
  )
}
function Actions({ item, actions }) {
  if (item.canDiscard && item.key === actions.removing)
    return (
      <div className="wi-actions">
        <Button size="sm" variant="ghost" onClick={() => actions.ask(null)}>
          取消
        </Button>
        <Button size="sm" variant="destructive" onClick={() => actions.discard(item)}>
          确认放弃本批
        </Button>
      </div>
    )
  return (
    <div className="wi-actions">
      {item.canDiscard && (
        <Button
          size="sm"
          className="text-muted-foreground"
          variant="ghost"
          onClick={() => actions.ask(item.key)}
        >
          放弃
        </Button>
      )}
      <Button
        size="sm"
        variant={item.group === 'deck' || item.group === 'review' ? 'default' : 'outline'}
        onClick={() => actions.enter(item)}
      >
        {item.action}
        <ArrowRight />
      </Button>
    </div>
  )
}
function Section({ items, group, actions }) {
  const [page, set] = useState(0)
  const current = Math.min(page, Math.max(0, Math.ceil(items.length / 10) - 1))
  const [name, Icon] = groups[group]
  return (
    <section className="wi-section" aria-label={name}>
      <h3>
        {name}
        <span>{items.length}</span>
      </h3>
      <ul className="wi-rows">
        {items.slice(current * 10, current * 10 + 10).map((item) => (
          <li key={item.key}>
            <span className="wi-symbol" data-kind={group}>
              <Icon size={17} aria-hidden />
            </span>
            <Summary item={item} />
            <Actions item={item} actions={actions} />
          </li>
        ))}
      </ul>
      <Pager page={current} set={set} count={items.length} />
    </section>
  )
}

export function InboxList({ items, tab, actions }) {
  if (!items.length)
    return (
      <div className="wi-empty">
        <CheckCircle2 size={24} />
        <p>{tab === 'review' ? '没有待审核的内容' : '暂无后台任务'}</p>
      </div>
    )
  return Object.keys(groups).map((group) => {
    const rows = items.filter((item) => item.group === group)
    return rows.length ? <Section key={group} items={rows} group={group} actions={actions} /> : null
  })
}
