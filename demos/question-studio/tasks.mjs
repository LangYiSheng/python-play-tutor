import { isFree, isSlide, newQ, pending, plan, points, routes, start, commit } from './model.mjs'
import { applyAccepted, fixedPlacements, nativeId, names } from './activity-data.mjs'

export const stages = ['config', 'trial', 'review', 'finish']
export const originLabels = {
  goals: '知识点练习',
  fixed: '固定题单',
  exam: '章末测验',
  coding: '编程练习',
  single: '随堂练习',
  batch: '批量插页',
  kp: '章节知识点',
  paper: '离线试卷',
  bank: '智能题库',
}
export const backLabels = {
  goals: '抽题预览',
  fixed: '题单',
  exam: '试卷',
  coding: '题单',
  single: '随堂练习',
  batch: '插页方案',
  kp: '知识点',
  paper: '离线卷',
  bank: '题库',
}
export const sources = (db) => [...Object.values(db.works), ...db.parked]
export const batches = (db) =>
  [...sources(db), ...db.extra].filter((w) => w.mode || w.recent.length).sort((a, b) => b.batch - a.batch)
export const findTask = (db, n) => batches(db).find((x) => x.batch === n)
export const forSource = (db, host) => batches(db).filter((x) => x.origin === host.origin)
export const inProgress = (w) => !!w.mode
export const countPending = (db, w) => forSource(db, w).filter(inProgress).length

// An origin belongs to one activity or insertion point. A batch has its own id and lifetime.
export function normalize(db) {
  db.parked ??= []
  db.extra ??= []
  db.nextBatch ??= 1
  db.nextOrigin ??= 1
  for (const w of sources(db)) {
    w.origin ??= db.nextOrigin++
    if ((w.mode || w.recent.length) && !w.batch) w.batch = db.nextBatch++
  }
  if (stages.includes(db.view)) {
    const w = db.works[db.id]
    w.mode = db.view
    w.batch ??= db.nextBatch++
    db.panel = w.batch
    db.view = 'home'
  }
  if (db.view === 'tasks') {
    db.panel = 'course'
    db.view = 'chapter'
  }
  if (typeof db.panel === 'number' && !findTask(db, db.panel)?.mode) db.panel = null
  return db
}
export function storeCurrent(db, live) {
  const w = db.works[db.id]
  if (!live || live.origin !== w.origin || !nativeId(w.id) || db.view !== 'home') return
  if (!live.state.selected.length && !live.state.allocation && !live.state.manual && !w.assembly) return
  w.assembly = structuredClone(live.state)
  w.title = w.assembly.title
  w.saved = true
  if (w.activityId) w.personal = true
}
export function putSource(db, next) {
  const prev = db.works[next.id]
  if (prev.origin === next.origin && prev.origin) return
  // Keep the exact original worksheet when the teacher starts a second worksheet of the same kind.
  db.parked = db.parked.filter((x) => x.origin !== next.origin)
  if (
    prev.mode ||
    prev.saved ||
    prev.personal ||
    prev.recent.length ||
    db.extra.some((x) => x.origin === prev.origin)
  )
    db.parked.push(prev)
  db.works[next.id] = next
}
export function visit(db, origin, batch = null) {
  const host = sources(db).find((w) => w.origin === origin)
  if (!host) return
  putSource(db, host)
  db.id = host.id
  db.view = 'home'
  db.panel = batch
}
export function attach(db, w) {
  w.batch = db.nextBatch++
  w.running = null
  db.panel = w.batch
  db.view = 'home'
}
export function additional(db, base) {
  const alt = structuredClone(base)
  const rows = (plan(alt).length ? plan(alt) : alt.slots).map((s) => {
    const { ready, q, place, ...rest } = s
    return rest
  })
  if (!rows.length) return
  alt.slots = rows
  alt.bankOnly = true
  alt.alternative = true
  alt.replaceAll = false
  alt.repeat = (base.repeat || 0) + 1 + db.extra.filter((x) => x.origin === base.origin).length
  start(alt, rows, '备选题')
  db.extra.push(alt)
  attach(db, alt)
}
export function dropBatch(db, w) {
  if (w.alternative) db.extra = db.extra.filter((x) => x.batch !== w.batch)
  else {
    for (const s of w.slots) delete s.q
    Object.assign(w, { mode: '', running: null, current: 0, targets: [], trial: null })
  }
  if (db.panel === w.batch) db.panel = null
}
export function launchJob(w, trial) {
  if (w.running) return
  const open = plan(w).filter((s) => !s.q)
  const ids = (trial ? open.slice(0, 1) : open).map((s) => s.id)
  if (!ids.length) return
  w.running = { ids, i: 0, trial }
}
export function stopJob(w) {
  w.running = null
  w.mode = pending(w).length ? 'review' : 'config'
  w.current = pending(w)[0]?.id ?? w.targets[0]
}
// Compare against unfinished work too, so two open tasks do not silently generate the same example.
export function comparisonPool(db, w) {
  const others = batches(db).filter((t) => t.mode && t.batch !== w.batch)
  return [
    ...db.bank,
    ...db.drafts,
    ...others.flatMap((t) => {
      const rows = pending(t)
      if (t.trial?.q) rows.push(t.trial)
      return rows.map(({ q }) => ({ ...q, id: '第 ' + t.batch + ' 批' }))
    }),
  ]
}
export function advance(db) {
  for (const w of batches(db)) {
    const job = w.running
    if (!job) continue
    const { ids, trial } = job
    const rows = plan(w)
    const pool = comparisonPool(db, w)
    const chunk = Math.ceil(ids.length / 30)
    for (let step = 0; step < chunk && job.i < ids.length; step++) {
      const sid = ids[job.i++]
      const row = rows.find((s) => s.id === sid)
      if (!row || row.q) continue
      const q = newQ(w, row, rows.indexOf(row), 0, pool)
      if (trial) w.trial = { ...row, q }
      else row.q = q
    }
    if (job.i === ids.length) {
      w.running = null
      w.current = trial ? w.trial?.id : rows.find((s) => s.q && !s.q.approved)?.id || rows[0]?.id
      w.mode = trial && w.trial ? 'trial' : 'review'
    }
  }
}
export function taskState(w) {
  if (w.running) return '生成中 ' + w.running.i + '/' + w.running.ids.length
  if (!w.mode) return '已入库 ' + w.recent.length + ' 题'
  if (w.mode === 'trial') return '待看样题'
  if (w.mode === 'finish') return '待入库'
  const waiting = pending(w).filter((s) => !s.q.approved).length
  if (waiting) return '待审 ' + waiting + ' 题'
  if (w.mode === 'review') return '待入库'
  return '待配置'
}
export function actionName(w) {
  return w.running
    ? '查看进度'
    : !w.mode
      ? '回到原处'
      : w.mode === 'config'
        ? '继续配置'
        : w.mode === 'trial'
          ? '查看样题'
          : w.mode === 'finish'
            ? '确认入库'
            : '继续审题'
}
export function taskName(w) {
  if (w.id === 'single') return '循环结构 · 第 ' + w.slide + ' 页'
  if (w.id === 'batch') return '循环结构 · 按知识点插页'
  if (w.id === 'kp') return points[w.scope[0]][0]
  return w.title || routes[w.id][0]
}
export function taskTarget(w) {
  if (w.bankOnly) return w.alternative ? '备选 · 仅入题库' : '仅入题库'
  if (isFree(w.id)) return '存入题库'
  if (w.id === 'goals') return '补充题池'
  if (isSlide(w.id)) return w.id === 'single' ? '插入课件' : '回填插页方案'
  return w.replaceAll ? '整套重出' : w.id === 'exam' ? '回填试卷' : '加入题单'
}
// Upon return, use the current vacancies. A teacher can keep selecting questions while a job runs.
export function forPaper(snapshot, w, accepted) {
  if (w.bankOnly || w.id === 'goals') return []
  if (Array.isArray(snapshot?.fixedPlan)) {
    const matches = fixedPlacements(snapshot, w, accepted)
    return accepted.filter((s) => matches.has(s))
  }
  if (!snapshot || w.replaceAll) return accepted
  const limit = Math.max(0, (snapshot.totalTargetCount ?? Infinity) - snapshot.selected.length)
  const open = { ...snapshot.vacancies }
  if (!Object.keys(open).length || w.reason === '未覆盖知识点') return accepted.slice(0, limit)
  return accepted
    .filter((s) => {
      const key = s.k >= 7 && !snapshot.splitCoding ? 'python' : names[s.k]
      if (!open[key]) return false
      open[key]--
      return true
    })
    .slice(0, limit)
}
export function acceptBatch(db, w, insert) {
  const host = db.works[db.id]
  if (w.origin !== host.origin || w.running || w.mode !== 'finish') return
  const accepted = plan(w).filter((s) => s.q?.approved && !s.q.risk)
  if (!accepted.length) return
  const bankOnly = w.bankOnly
  const before = host.assembly?.selected || []
  commit(db, w)
  if (!bankOnly) {
    applyAccepted(host, forPaper(host.assembly, w, accepted))
    w.inserted = w.id === 'single' || insert
  }
  host.refresh = (host.refresh || 0) + 1
  host.receipt = {
    count: accepted.length,
    bankOnly,
    filled: !bankOnly ? (host.assembly?.selected || []).filter((id) => !before.includes(id)).length : 0,
  }
  db.panel = null
}
