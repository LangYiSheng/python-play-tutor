import { beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InboxPane } from './inbox'
import { initial, inFlight, launchOther, startBatch, task, run, tick } from './workflow.mjs'
import { itemsFor } from './inbox-items.mjs'

let db
const context = { requestedDeck: null, requestDeck: vi.fn() }
vi.mock('@/features/assessments/authoring-flow', () => ({ useAuthoringFlow: () => context }))
vi.mock('./store', () => ({
  useDemo: () => ({ db }),
  update: (fn) => fn(db),
  stash: vi.fn(),
  notify: vi.fn(),
}))
beforeEach(() => {
  db = initial()
  context.requestedDeck = null
  vi.clearAllMocks()
})
function mount(tab = 'review') {
  const close = vi.fn()
  const pane = () => <InboxPane tab={tab} close={close} />
  const view = render(pane())
  return { ...view, close, refresh: () => view.rerender(pane()) }
}
const button = (name) => screen.getByRole('button', { name })
function activeJob(complete = true) {
  launchOther(db, 'bank', 51)
  startBatch(db)
  run(db)
  if (complete) for (let i = 0; i < 60 && inFlight(db); i++) tick(db)
  return task(db)
}

test('待审核只显示清单并按整份课件计数', () => {
  const before = structuredClone(db)
  mount()
  expect(screen.queryByRole('group', { name: '待处理布局' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^(清单|预览|看板)$/ })).not.toBeInTheDocument()
  expect(screen.getByRole('region', { name: '课件讲稿' })).toHaveTextContent('课件讲稿1')
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(button('审核整份')).toBeVisible()
  expect(db).toEqual(before)
})

test('已入库清单按十条分页，返回任务时保留页码与滚动位置', async () => {
  const user = userEvent.setup()
  db.completed = Array.from({ length: 11 }, (_, i) => ({
    id: 'bank',
    batch: i + 1,
    origin: i + 1,
    title: '任务 ' + (i + 1),
    scope: [50],
    recent: [db.bank[0].id],
  }))
  const { container } = mount('jobs')
  expect(screen.getAllByRole('listitem')).toHaveLength(10)
  await user.click(button('下一页'))
  expect(screen.getByText('任务 11')).toBeVisible()
  container.scrollTop = 65
  await user.click(button('查看题目'))
  expect(container.scrollTop).toBe(0)
  expect(screen.getByText(db.bank[0].stem)).toBeVisible()
  await user.click(button('返回后台任务'))
  expect(button('上一页')).toBeEnabled()
  expect(screen.getByText('任务 11')).toBeVisible()
  expect(container.scrollTop).toBe(65)
})

test('按 PPT 进入、暂存修改，空白不可通过，整份审核后退出', async () => {
  const user = userEvent.setup()
  const view = mount()
  await user.click(button('审核整份'))
  const fields = screen.getAllByRole('textbox')
  expect(fields).toHaveLength(4)
  fireEvent.change(fields[0], { target: { value: '  ' } })
  view.refresh()
  expect(button('整份通过')).toBeDisabled()
  fireEvent.change(fields[0], { target: { value: '让学生先观察这段循环。' } })
  view.refresh()
  await user.click(button('暂存退出'))
  await user.click(button('审核整份'))
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('让学生先观察这段循环。')
  await user.click(button('整份通过'))
  await user.click(button('确认通过'))
  expect(db.scripts[0].approved).toBe(true)
  expect(screen.getByText('没有待审核的内容')).toBeVisible()
})

test('课件入口可直接打开指定的讲稿', () => {
  context.requestedDeck = 8
  mount()
  expect(button('整份通过')).toBeVisible()
  expect(context.requestDeck).toHaveBeenCalledWith(null)
})
test('按命题任务审核并返回对应批次', async () => {
  const user = userEvent.setup()
  const t = activeJob()
  db.step = 0
  const view = mount()
  expect(screen.getAllByRole('button', { name: '审核本批' })).toHaveLength(1)
  expect(button('审核整份')).toBeVisible()
  await user.click(button('审核本批'))
  expect(view.close).toHaveBeenCalledTimes(1)
  expect(task(db).batch).toBe(t.batch)
  expect(db.step).toBe(3)
})
test('任务可追踪进度，放弃需要确认且只移除目标任务', async () => {
  const user = userEvent.setup()
  activeJob(false)
  const view = mount('jobs')
  expect(screen.getByRole('progressbar')).toBeVisible()
  tick(db)
  view.refresh()
  expect(screen.getByRole('progressbar')).toHaveAttribute('value', '1')
  await user.click(button('放弃'))
  await user.click(button('取消'))
  expect(button('查看进度')).toBeVisible()
  await user.click(button('放弃'))
  await user.click(button('确认放弃本批'))
  view.refresh()
  expect(inFlight(db)).toBe(false)
  expect(itemsFor(db, 'review').map((i) => i.group)).toEqual(['deck'])
})
test('旧题库批次不再显示备选，已入库可翻题并返回', async () => {
  const user = userEvent.setup()
  db.completed = [
    {
      id: 'bank',
      batch: 12,
      origin: 20,
      alternative: true,
      title: '智能题库 · 备选题',
      scope: [50],
      recent: [db.bank[0].id, db.bank[1].id],
    },
  ]
  mount('jobs')
  expect(screen.queryByText(/备选/)).not.toBeInTheDocument()
  expect(screen.getByText(/题库出题/)).toBeVisible()
  await user.click(button('查看题目'))
  expect(screen.getByText(db.bank[0].stem)).toBeVisible()
  await user.click(button('下一题'))
  expect(screen.getByText(db.bank[1].stem)).toBeVisible()
  await user.click(button('返回后台任务'))
  expect(button('查看题目')).toBeVisible()
})
