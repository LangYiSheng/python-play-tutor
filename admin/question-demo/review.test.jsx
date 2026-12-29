import { render, screen, fireEvent } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { pending } from '../../demos/question-studio/model.mjs'
import { initial, launchOther, startBatch, run, tick, inFlight, task } from './workflow.mjs'
import { Review } from './review'

let db
vi.mock('./store', () => ({
  useDemo: () => ({ t: task(db) }),
  update: (fn) => fn(db, task(db)),
  notify: vi.fn(),
}))
const button = (name) => screen.getByRole('button', { name })
function setup() {
  db = initial()
  launchOther(db, 'bank', 51)
  startBatch(db)
  run(db)
  for (let i = 0; i < 50 && inFlight(db); i++) tick(db)
  const t = task(db)
  for (const s of pending(t)) s.q.risk = false
  pending(t)[1].q.risk = true
  const { rerender } = render(<Review />)
  const click = (name) => {
    fireEvent.click(button(name))
    rerender(<Review />)
  }
  return { t, click, before: db.bank.length }
}

test('逐题确认会自动前进，疑似重复要先复核，可退回撤销和重新通过', () => {
  const { t, click, before } = setup()
  const [first, second, third] = pending(t)
  click('通过本题')
  expect(first.q.approved).toBe(true)
  expect(t.current).toBe(second.id)
  expect(button('通过本题')).toBeDisabled()
  expect(db.bank).toHaveLength(before)
  click('上一题')
  click('撤销通过')
  expect(first.q.approved).toBe(false)
  expect(button('入库已通过的题')).toBeDisabled()
  click('通过本题')
  click('保留此题')
  click('通过本题')
  expect(t.current).toBe(third.id)
  click('入库已通过的 2 题')
  expect(db.bank).toHaveLength(before + 2)
  expect(pending(t)[0].id).toBe(third.id)
  expect(screen.getByRole('heading', { name: '第 3 题' })).toBeVisible()
  expect(button('入库已通过的题')).toBeDisabled()
  expect(button('更多入库方式')).toBeVisible()
})
test('换题后需要重新确认，逐题入库不会带上还没看的题', () => {
  const { t, click, before } = setup()
  const [first, second, third] = pending(t)
  click('通过本题')
  click('上一题')
  click('换一道')
  expect(first.q.approved).toBeFalsy()
  expect(button('入库已通过的题')).toBeDisabled()
  click('下一题')
  click('下一题')
  click('通过本题')
  click('入库已通过的 1 题')
  expect(db.bank).toHaveLength(before + 1)
  expect(pending(t)).toContain(first)
  expect(pending(t)).toContain(second)
  expect(pending(t)).not.toContain(third)
})
