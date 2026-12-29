import { beforeEach, expect, test } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildQuestion } from '../../demos/question-studio/model.mjs'
import { LessonPlan } from './lesson-plan'
import { read, resetDemo, update } from './store'
import { host, launchOther } from './workflow.mjs'

const work = () => host(read())
const button = (name) => screen.getByRole('button', { name })
const checkbox = (name) => screen.getByRole('checkbox', { name })
const preview = (page) => screen.getByRole('article', { name: '课件预览，第 ' + page + ' 页' })
const question = (p, k, id) => ({ ...buildQuestion({ p, k }), id, approved: true, use: '通用' })
beforeEach(() => resetDemo(true))

test('按课件顺序列出四类题型，点击知识点、切页和编辑题量都能切换预览与选题范围', async () => {
  const user = userEvent.setup()
  update((db) => {
    db.scripts[0].pages.reverse()
    db.bank = [question(51, 1, 'Q51')]
    launchOther(db, 'batch')
  })
  render(<LessonPlan />)
  const matrix = within(screen.getByRole('table', { name: '随堂练习题型分布' }))
  expect(matrix.getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
    '页码知识点',
    '单选',
    '多选',
    '判断',
    '填空',
    '新增',
    '已插入',
  ])
  expect(matrix.getAllByRole('button', { name: /^预览第/ }).map((c) => c.textContent.slice(0, 2))).toEqual([
    '12',
    '18',
    '24',
    '29',
  ])
  expect(preview(12)).toBeVisible()
  await user.click(button(/^预览第 18 页/))
  expect(preview(18)).toBeVisible()
  expect(screen.getByText(read().scripts[0].pages.find((x) => x.p === 51).text)).toBeVisible()
  expect(button('改用 AI Q51')).toBeEnabled()
  await user.click(button('下一个知识点'))
  expect(preview(24)).toBeVisible()
  expect(screen.queryByRole('button', { name: '改用 AI Q51' })).not.toBeInTheDocument()
  await user.click(button('增加 第 29 页 多选'))
  expect(preview(29)).toBeVisible()
  expect(work().slots.filter((s) => s.p === 53)).toHaveLength(2)
  expect(button('下一个知识点')).toBeDisabled()
})

test('批量可取消全选、通过格子直接加页，勾选零题的页面会提示', async () => {
  const user = userEvent.setup()
  update((db) => launchOther(db, 'batch'))
  render(<LessonPlan />)
  await user.click(checkbox('全选可出题页'))
  expect(work().scope).toEqual([])
  expect(work().slots).toHaveLength(0)
  await user.click(button('增加 第 18 页 判断'))
  expect(work().scope).toEqual([51])
  expect(work().slots).toMatchObject([{ p: 51, k: 2 }])
  expect(checkbox('全选可出题页')).toHaveAttribute('aria-checked', 'mixed')
  await user.click(button('减少 第 18 页 判断'))
  expect(screen.getByText('未配')).toBeVisible()
  await user.click(checkbox('选择第 18 页'))
  expect(screen.queryByText('未配')).not.toBeInTheDocument()
  await user.click(checkbox('全选可出题页'))
  expect(work().scope).toEqual([50, 51, 52, 53])
  expect(work().slots).toHaveLength(4)
})

test('本页出题只显示当前页，预览题目及答案，选用同题型库题可原位改回 AI', async () => {
  const user = userEvent.setup()
  update((db) => {
    db.bank = [
      question(51, 0, '同页'),
      question(51, 1, '多选'),
      question(52, 0, '跨页'),
      question(51, 6, '构造'),
    ]
    launchOther(db, 'single', 51)
  })
  render(<LessonPlan />)
  expect(preview(18)).toBeVisible()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(button('全部出新题')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: /^预览题目/ })).not.toBeInTheDocument()
  await user.click(button('题库优先'))
  expect(screen.queryByRole('button', { name: /跨页|构造|下一个知识点/ })).not.toBeInTheDocument()
  expect(work().slots).toHaveLength(1)
  const first = work().slots[0].id
  await user.click(button(/^预览题目 同页/))
  expect(await screen.findByText('参考答案')).toBeVisible()
  expect(work().slots).toMatchObject([{ id: first, ready: { id: '同页' } }])
  expect(screen.getByRole('status')).toHaveTextContent('题库选用 1 道AI 出 0 道')
  await user.click(button('选用 多选'))
  expect(work().slots).toHaveLength(2)
  await user.click(button('改用 AI 同页'))
  expect(work().targets).toEqual([first])
  expect(work().slots[0].ready).toBeUndefined()
  expect(work().slots[1].ready.id).toBe('多选')
  await user.click(button('全部出新题'))
  expect(work().targets).toHaveLength(2)
  expect(screen.queryByRole('button', { name: /^(改用 AI|选用)/ })).not.toBeInTheDocument()
  await user.click(button('题库优先'))
  expect(work().targets).toEqual([first])
  expect(work().slots[1].ready.id).toBe('多选')
})

test('已插入题目占用上限，满额后仍可用同题型库题替换 AI', async () => {
  const user = userEvent.setup()
  update((db) => {
    db.bank = [0, 1, 2, 3, 4, 5].map((i) => question(50, i % 4, 'Q' + i))
    db.inserted = ['Q0', 'Q1', 'Q2']
    launchOther(db, 'single', 50)
  })
  render(<LessonPlan />)
  const amount = screen.getByLabelText('第 12 页 单选数量')
  await user.click(amount)
  await user.keyboard('9{Enter}')
  expect(work().slots).toHaveLength(2)
  expect(button('增加 第 12 页 单选')).toBeDisabled()
  expect(button(/^预览题目 Q0/)).toBeVisible()
  await user.click(button('题库优先'))
  expect(button('选用 Q5')).toBeDisabled()
  await user.click(button('改用 AI Q4'))
  await user.click(button('选用 Q4'))
  expect(work().slots).toHaveLength(2)
  expect(work().slots[0].ready.id).toBe('Q4')
  expect(screen.queryByRole('button', { name: '选用 Q0' })).not.toBeInTheDocument()
  expect(read().inserted).toEqual(['Q0', 'Q1', 'Q2'])
})

test('待审核时锁定题量与题库选择，仍然可以查看各页', async () => {
  const user = userEvent.setup()
  update((db) => {
    db.bank = [question(50, 0, 'Q1')]
    launchOther(db, 'batch')
    const t = host(db)
    t.mode = 'review'
    t.slots[1].q = question(t.slots[1].p, t.slots[1].k, '草稿')
  })
  render(<LessonPlan />)
  expect(checkbox('选择第 12 页')).toHaveAttribute('aria-disabled', 'true')
  expect(button('增加 第 12 页 单选')).toBeDisabled()
  expect(button('改用 AI Q1')).toBeDisabled()
  expect(button('全部出新题')).toBeDisabled()
  await user.click(button('下一个知识点'))
  expect(preview(18)).toBeVisible()
})

test('批量切换来源后预览页和题量不变，题库优先恢复选题，不自动生成或插入', async () => {
  const user = userEvent.setup()
  update((db) => {
    db.bank = [question(50, 0, 'Q50'), question(51, 1, 'Q51'), question(52, 2, 'Q52')]
    launchOther(db, 'batch')
  })
  render(<LessonPlan />)
  expect(button('题库优先')).toHaveAttribute('aria-pressed', 'true')
  await user.click(button('增加 第 18 页 判断'))
  const before = work().slots
  await user.click(button('全部出新题'))
  expect(preview(18)).toBeVisible()
  expect(screen.queryByRole('button', { name: /^改用 AI/ })).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('AI 出 5 道')
  expect(work().targets).toEqual(before.map((s) => s.id))
  await user.click(button('题库优先'))
  expect(work().slots).toEqual(before)
  expect(button('改用 AI Q51')).toBeVisible()
  expect(work().running).toBeFalsy()
  expect(read().inserted).toEqual([])
})

test('独立插页只预览草稿内的题和剩余空位，忽略同页其他已满的插页', () => {
  update((db) => {
    db.bank = Array.from({ length: 7 }, (_, i) => question(50, 0, 'q' + i))
    launchOther(db, 'single', 50)
    db.inserted = ['q0', 'q1', 'q2', 'q3', 'q4']
    host(db).lessonDraft = { existingQuestionIds: ['q5'] }
  })
  render(<LessonPlan />)
  expect(button(/^预览题目 q5/)).toBeVisible()
  expect(screen.queryByRole('button', { name: /^预览题目 q0/ })).not.toBeInTheDocument()
  expect(button('增加 第 12 页 单选')).toBeEnabled()
})
