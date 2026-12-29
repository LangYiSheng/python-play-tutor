import { useSyncExternalStore } from 'react'
import { initial, loadPreview, tick, inFlight, host, task, stashPlan } from './workflow.mjs'
import { normalize } from '../../demos/question-studio/tasks.mjs'
import { toast } from '@/components/ui/toast'
const key = 'teacher.question-workflow.v1'
let state
try {
  state = JSON.parse(localStorage.getItem(key))
} catch {
  /* A missing demo is initialized below. */
}
const migrate = state?.demoVersion !== 2
state = loadPreview(state)
let timer
const listeners = new Set()
const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export const read = () => state
export const live = { current: null }
export function update(fn) {
  const db = structuredClone(state)
  fn(db, task(db), host(db))
  return replace(normalize(db))
}
export function resetDemo(empty) {
  replace(initial(state, empty))
}
function persist() {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return true
  } catch {
    toast.add({ title: '浏览器存储空间不足，未能暂存', type: 'error' })
    return false
  }
}
function replace(db) {
  state = db
  const saved = persist()
  listeners.forEach((f) => f())
  schedule()
  return saved
}
function schedule() {
  if (inFlight(state) && !timer) timer = setInterval(() => update(tick), 430)
  else if (!inFlight(state) && timer) {
    clearInterval(timer)
    timer = null
  }
}
if (migrate) persist()
schedule()
export function useDemo() {
  const db = useSyncExternalStore(subscribe, read)
  return { db, w: host(db), t: task(db) }
}
export function stash(db) {
  const current = live.current
  const w = host(db)
  if (!db.step || !current || current.origin !== w.origin) return
  stashPlan(w, current.plan.state)
}
window.addEventListener('pagehide', () => {
  if (state.step) update(stash)
})
export const notify = (title, type = 'success') => toast.add({ title, type })
