import { chapters, chapter, pending, points } from '../../demos/question-studio/model.mjs'
import { actionName, originLabels, taskName } from '../../demos/question-studio/tasks.mjs'
import { queueFor, hasPassed } from './queue.mjs'
import { currentJobs, stateLabel } from './workflow.mjs'

function scopeFor(ids) {
  const topics = [...new Set(ids)].filter((p) => points[p])
  const labels = [...new Set(topics.map((p) => chapters[chapter(p)]).filter(Boolean))]
  return {
    topics,
    chapter: labels.length === 1 ? labels[0] : labels.length ? '跨章节' : '未分章',
  }
}
function job(t, group) {
  const history = group === 'done'
  const review = group === 'review'
  const wait = history ? [] : pending(t)
  const risk = wait.filter((s) => s.q.risk).length
  const passed = wait.filter(hasPassed).length
  const lesson = t.lesson && !t.bankOnly
  const ready = t.mode === 'review' && passed > 0 && passed === wait.length
  const running = t.running
  const type = t.id === 'bank' ? '题库出题' : originLabels[t.id]
  let title = taskName(t)
  if (t.id === 'bank' && (title === originLabels.bank || /备选/.test(title))) {
    const scope = scopeFor(t.scope || [])
    title =
      scope.topics.length === 1 ? points[scope.topics[0]][0] : scope.chapter.split('　').at(-1) + ' · ' + type
  }
  const count = history ? t.recent.length : review ? wait.length : 0
  let status = history || review ? '' : stateLabel(t)
  if (running) status = (running.trial ? '试出题' : '生成中') + ' ' + running.i + '/' + running.ids.length
  if (t.mode === 'review') {
    status = ready
      ? lesson
        ? '已通过，待插入'
        : '已通过，待入库'
      : passed
        ? '已通过 ' + passed + '/' + wait.length
        : review
          ? ''
          : '待审 ' + wait.length + ' 题'
  }
  return {
    key: group + '-' + t.origin + '-' + (t.batch || 'draft'),
    group,
    task: t,
    title,
    risk,
    progress: running || null,
    status,
    summary: [title.includes(type) ? '' : type, t.batch && '第 ' + t.batch + ' 批', count && count + ' 题']
      .filter(Boolean)
      .join(' · '),
    action: history
      ? '查看题目'
      : ready
        ? lesson
          ? '继续插入'
          : '确认入库'
        : review
          ? '审核本批'
          : t.mode === 'review'
            ? '去审核'
            : t.mode
              ? actionName(t)
              : t.finished
                ? '查看题单'
                : '继续配题',
    canDiscard: !!t.mode && !review && !history,
  }
}
function script(deck) {
  const scope = scopeFor(deck.pages.map((page) => page.p))
  return {
    key: 'deck-' + deck.id,
    group: 'deck',
    deck,
    title: deck.title,
    summary: scope.chapter.split('　')[0] + ' · ' + deck.pages.length + ' 页讲稿',
    action: '审核整份',
  }
}

export function itemsFor(db, tab) {
  const { review, decks, all, running } = queueFor(db, currentJobs(db))
  if (tab === 'review') return [...review.map((t) => job(t, 'review')), ...decks.map(script)]
  return [
    ...running.map((t) => job(t, 'running')),
    ...all.filter((t) => !t.running).map((t) => job(t, 'task')),
    ...(db.completed || []).filter((t) => t.id !== 'paper').map((t) => job(t, 'done')),
  ]
}
