import { beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DemoBank } from './bank'
import { initial, host } from './workflow.mjs'
import { putQuestion } from './library.mjs'

let db
vi.mock('./store', () => ({
  useDemo: () => ({ db }),
  read: () => db,
  update: (fn) => fn(db),
  resetDemo: vi.fn(),
  notify: vi.fn(),
}))
beforeEach(() => {
  db = initial()
  history.replaceState(null, '', '/teacher/assessments?course=7&view=matrix')
})
const button = (name) => screen.getByRole('button', { name })

test('章节目录直接看题和改题，题型分布默认收起', async () => {
  const user = userEvent.setup()
  render(<DemoBank courseId={7} routeSearch="?course=7" />)
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  expect(button('题型分布')).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  const q = db.bank[0]
  const entry = screen.getByTitle(q.stem)
  await user.click(entry)
  const details = () => screen.getByRole('region', { name: '题目详情 ' + q.id })
  expect(entry).toHaveAttribute('aria-expanded', 'true')
  expect(entry.closest('article')).toContainElement(details())
  expect(within(details()).getByText(q.explain)).toBeVisible()
  expect(new URL(location.href).searchParams.get('question')).toBe(q.id)
  await user.click(button('编辑题目'))
  const stem = '修改后，一共累计了几次？'
  fireEvent.change(screen.getByLabelText('题干'), { target: { value: stem } })
  await user.click(button('保存修改'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(entry).toHaveTextContent(stem)
  expect(details()).toBeVisible()
  await user.click(button('收起题目'))
  expect(screen.queryByRole('region', { name: '题目详情 ' + q.id })).not.toBeInTheDocument()
  expect(new URL(location.href).searchParams.has('question')).toBe(false)
})

test('旧看题链接直接展开第二页的题目，收起后仍在这一页', async () => {
  const q = db.bank.at(-1)
  render(<DemoBank courseId={7} routeSearch={'?view=reader&question=' + q.id} />)
  expect(screen.getByRole('region', { name: '题目详情 ' + q.id })).toBeVisible()
  expect(button('上一页')).toBeEnabled()
  await userEvent.setup().click(button('收起题目'))
  expect(button('上一页')).toBeEnabled()
  expect(screen.getByTitle(q.stem)).toBeVisible()
})

test('展开后聚焦题干、选项与解析，题号和来源可从更多操作查看', async () => {
  const user = userEvent.setup()
  const q = db.bank.find((item) => item.id === 'Q114')
  render(<DemoBank courseId={7} routeSearch={'?question=' + q.id} />)
  const detail = screen.getByRole('region', { name: '题目详情 ' + q.id })
  expect(detail).not.toHaveTextContent('未使用')
  expect(detail).not.toHaveTextContent(q.id)
  expect(button('收起题目')).toHaveAccessibleDescription(expect.stringContaining(q.stem))
  expect(within(detail).getByText(q.explain)).toBeVisible()
  await user.click(button('参考答案'))
  expect(within(detail).queryByText(q.explain)).not.toBeInTheDocument()
  await user.click(button('查看答案与解析'))
  expect(within(detail).getByText(q.explain)).toBeVisible()
  button('更多操作 ' + q.id).focus()
  await user.keyboard('{ArrowDown}')
  expect(await screen.findByRole('menu')).toHaveTextContent(q.id + ' · 示例 · 未使用')
  await user.keyboard('{Escape}')
  expect(detail).toBeVisible()
})

test('已使用的题目保留活动名称和只读提醒', () => {
  const q = db.bank.at(-1)
  db.activities.push({ title: '章节随测', question_ids: [q.id] })
  render(<DemoBank courseId={7} routeSearch={'?question=' + q.id} />)
  expect(screen.getByText('已用于章节随测，仅可查看')).toBeVisible()
  expect(button('编辑题目')).toBeDisabled()
})

test('演示数据与导入、导出共用菜单', async () => {
  render(<DemoBank courseId={7} routeSearch="?course=7" />)
  button('导入与导出').focus()
  await userEvent.setup().keyboard('{ArrowDown}')
  const menu = within(await screen.findByRole('menu'))
  for (const name of ['导入编程题', '学习通预检与导出', '恢复 12 道示例题', '从空题库开始']) {
    expect(menu.getByRole('menuitem', { name })).toBeVisible()
  }
})

test('矩阵切章不沿用上一个单元格的题型，补题后可在当前范围看到新题', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<DemoBank courseId={7} />)
  await user.click(button(/break 与 continue · 判断 · \d+ 道/))
  await user.click(button(/04.*分支结构/))
  expect(button('判断')).toHaveAttribute('aria-pressed', 'false')
  await user.click(button('补题 · 条件表达式 · 单选'))
  expect(host(db).slots).toMatchObject([{ p: 40, k: 0 }])
  putQuestion(db, { k: 0, p: 40, stem: '下面哪个条件成立？', answer: 'A', opts: ['1 > 0', '1 < 0'] })
  rerender(<DemoBank courseId={7} />)
  expect(button('条件表达式 · 单选 · 1 道')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('下面哪个条件成立？')).toBeVisible()
  expect(screen.queryByText('没有符合条件的题目')).not.toBeInTheDocument()
})

test('目录可用键盘展开和收起，切换分支不会改动已选知识点', async () => {
  const user = userEvent.setup()
  render(<DemoBank courseId={7} routeSearch="?point=52" />)
  const nav = within(screen.getByRole('navigation', { name: '章节与知识点' }))
  const toggle = nav.getByRole('button', { name: '展开分支结构' })
  toggle.focus()
  await user.keyboard('{Enter}')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(nav.getByRole('button', { name: /条件表达式/ })).toBeVisible()
  await user.keyboard('{Enter}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveFocus()
  expect(nav.getByRole('button', { name: /break 与 continue/ })).toHaveAttribute('aria-pressed', 'true')
})

test('收起再展开题型分布，保留知识点和题型筛选', async () => {
  const user = userEvent.setup()
  render(<DemoBank courseId={7} />)
  const cell = button(/break 与 continue · 判断 · \d+ 道/)
  cell.focus()
  await user.keyboard('{Enter}')
  expect(cell).toHaveFocus()
  expect(cell).toHaveAttribute('aria-pressed', 'true')
  const matches = db.bank.filter((q) => q.p === 52 && q.k === 2)
  expect(matches.length).toBeGreaterThan(0)
  for (const expanded of [false, true]) {
    await user.click(button('题型分布'))
    expect(button('题型分布')).toHaveAttribute('aria-expanded', String(expanded))
    expect(new URL(location.href).searchParams.has('view')).toBe(expanded)
    expect(screen.getByText(matches.length + ' 道题')).toBeVisible()
    for (const q of matches) expect(screen.getByText(q.stem)).toBeVisible()
    expect(new URL(location.href).searchParams.get('point')).toBe('52')
  }
})

test('全部章节按章汇总，点击题量查看本章题型，普通章节不显示额外定位和分页', async () => {
  const user = userEvent.setup()
  render(<DemoBank courseId={7} routeSearch="?view=matrix&chapter=all" />)
  const table = screen.getByRole('table', { name: '各章节题型分布' })
  expect(table.tBodies[0].rows).toHaveLength(3)
  const count = db.bank.filter((q) => q.k === 2 && [50, 51, 52, 53].includes(q.p)).length
  await user.click(within(table).getByRole('button', { name: '第五章 · 循环结构 · 判断 · ' + count + ' 道' }))
  expect(button('判断')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('table', { name: '各知识点题型分布' }).tBodies[0].rows).toHaveLength(4)
  expect(screen.queryByLabelText('定位知识点')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('知识点分页')).not.toBeInTheDocument()
  await user.click(button(/04.*分支结构/))
  expect(button('判断')).toHaveAttribute('aria-pressed', 'false')
})

test('大课程按章定位，125 个非连续编号知识点可翻页、找空位、补题、折叠后回到原行', async ({
  onTestFinished,
}) => {
  // Fixtures are scoped to this test. Do not populate the shared browser store.
  const model = await vi.importActual('../../demos/question-studio/model.mjs')
  const ids = Array.from({ length: 125 }, (_, i) => 9000 + i * 13)
  const extra = Object.fromEntries(
    Array.from({ length: 13 }, (_, i) => [7 + i, '第' + (i + 7) + '章　专题' + (i + 7)]),
  )
  const points = Object.fromEntries(ids.map((p, i) => [p, ['循环例题 ' + (i + 1), i + 1, '示例']]))
  vi.resetModules()
  vi.doMock('../../demos/question-studio/model.mjs', () => ({
    ...model,
    chapters: { ...model.chapters, ...extra },
    points: { ...model.points, ...points },
    pointIds: (chapter) => (Number(chapter) === 7 ? ids : model.pointIds(chapter)),
  }))
  onTestFinished(() => {
    vi.doUnmock('../../demos/question-studio/model.mjs')
    vi.resetModules()
  })
  const { DemoBank: LargeBank } = await import('./bank')
  const { putQuestion: add } = await import('./library.mjs')
  const user = userEvent.setup()
  const example = { k: 2, stem: '目标判断题', answer: '正确', use: '通用', difficulty: '适中' }
  add(db, { ...example, p: ids[119] })
  const page = <LargeBank courseId={7} routeSearch="?view=matrix&chapter=all" />
  const { rerender } = render(page)
  expect(screen.getByRole('navigation', { name: '章节与知识点' })).toBeVisible()
  fireEvent.change(screen.getByLabelText('定位章节'), { target: { value: '专题7' } })
  fireEvent.click(button('查看第7章 · 专题7的知识点'))
  const table = () => screen.getByRole('table', { name: '各知识点题型分布' })
  expect(table().tBodies[0].rows).toHaveLength(10)
  const pages = () => within(screen.getByRole('navigation', { name: '知识点分页' }))
  fireEvent.click(pages().getByRole('button', { name: '下一页' }))
  expect(within(table()).getByText('7.11 循环例题 11')).toBeVisible()
  fireEvent.change(screen.getByLabelText('定位知识点'), { target: { value: '没有这个知识点' } })
  expect(screen.getByText('没有匹配的知识点')).toBeVisible()
  expect(screen.queryByText('没有符合条件的题目')).not.toBeInTheDocument()
  fireEvent.click(button('清除知识点筛选'))
  expect(within(table()).getByText('7.1 循环例题 1')).toBeVisible()
  await user.click(screen.getByRole('combobox', { name: '按题量筛选' }))
  await user.click(await screen.findByRole('option', { name: '0 题' }))
  expect(screen.getByText('124 个知识点')).toBeVisible()
  fireEvent.change(screen.getByLabelText('定位知识点'), { target: { value: '7.115' } })
  expect(table().tBodies[0].rows).toHaveLength(1)
  fireEvent.click(button('补题 · 循环例题 115 · 判断'))
  expect(host(db).slots).toMatchObject([{ p: ids[114], k: 2 }])
  add(db, { ...example, p: ids[114], stem: '新增判断题' })
  rerender(<LargeBank courseId={7} />)
  expect(button('循环例题 115 · 判断 · 1 道')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('新增判断题')).toBeVisible()
  expect(pages().getByText('12 / 13')).toBeVisible()
  fireEvent.click(button('题型分布'))
  expect(screen.getByText('新增判断题')).toBeVisible()
  fireEvent.click(button('题型分布'))
  expect(pages().getByText('12 / 13')).toBeVisible()
  fireEvent.click(
    within(screen.getByRole('navigation', { name: '章节与知识点' })).getByRole('button', {
      name: /全部章节/,
    }),
  )
  expect(screen.getByLabelText('定位章节')).toHaveValue('')
  expect(button('判断')).toHaveAttribute('aria-pressed', 'false')
})
