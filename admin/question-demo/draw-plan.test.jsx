import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { PracticeDrawPlan } from '@/features/assessments/practice-draw-plan'

function fixture() {
  const point = { id: 51, title: 'while 循环', section: '5.2' }
  return {
    DrawQuestion: ({ id, showAnswers }) => (
      <div>
        {id}
        {showAnswers ? ' 的答案' : ''}
      </div>
    ),
    rows: [
      {
        pt: point,
        enabled: true,
        base: 2,
        need: 4,
        buffer: 2,
        pending: [],
        generating: 0,
        gap: 2,
        goal: {
          knowledge_point_id: 51,
          total: 2,
          reserve: 2,
          pool_by_kind: { single_choice: 4 },
          by_kind: {},
        },
      },
    ],
    sample: ['甲题', '乙题'].map((id) => ({ kpId: 51, question: { id, title: id, kind: 'single_choice' } })),
    fillPlan: { quotaByKpId: new Map([[51, { single: 2 }]]), total: 2 },
    onAdjustKpFillCount: vi.fn(),
    onUpdateGoalField: vi.fn(),
    onGoalRequirements: vi.fn(),
    onView: vi.fn(),
    onShowAnswers: vi.fn(),
    onRedraw: vi.fn(),
    onToggleKp: vi.fn(),
    onSelectAllKps: vi.fn(),
  }
}
const button = (name) => screen.getByRole('button', { name })

test('调整每轮题量和补题数互不混淆，题库充足时仍可加新题', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const { rerender } = render(<PracticeDrawPlan view="settings" {...state} />)
  expect(screen.getByRole('status')).toHaveTextContent(/每轮抽\s*2\s*道\s*共备\s*4\s*道/)
  await user.click(button('增加 while 循环 每轮题数'))
  expect(state.onUpdateGoalField).toHaveBeenCalledWith(51, 'total', 3)
  await user.click(button('减少 while 循环 补题数'))
  expect(state.onAdjustKpFillCount).toHaveBeenCalledWith(51, -1)
  state.rows[0].gap = 0
  rerender(<PracticeDrawPlan view="settings" {...state} fillPlan={{ quotaByKpId: new Map(), total: 0 }} />)
  await user.click(button('增加 while 循环 补题数'))
  expect(state.onAdjustKpFillCount).toHaveBeenLastCalledWith(51, 1)
})

test('直接在格内增减题型，锁定后所有数量都不能修改', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const { rerender } = render(<PracticeDrawPlan view="matrix" {...state} />)
  await user.click(button('增加 while 循环 多选题'))
  expect(state.onGoalRequirements).toHaveBeenCalledWith(
    state.rows[0].goal,
    expect.objectContaining({
      pool_by_kind: { single_choice: 4, multiple_choice: 1 },
    }),
  )
  await user.click(button('减少 while 循环 单选题'))
  expect(state.onGoalRequirements.mock.lastCall[1].pool_by_kind).toEqual({ single_choice: 3 })
  await user.click(button('增加 while 循环 每轮题数'))
  expect(state.onUpdateGoalField).toHaveBeenCalledWith(51, 'total', 3)
  expect(state.onAdjustKpFillCount).not.toHaveBeenCalled()
  rerender(<PracticeDrawPlan view="matrix" {...state} locked />)
  expect(button('增加 while 循环 判断题')).toBeDisabled()
  expect(screen.getByLabelText('while 循环 单选题数量')).toBeDisabled()
  expect(button('增加 while 循环 每轮题数')).toBeDisabled()
  expect(state.onGoalRequirements).toHaveBeenCalledTimes(2)
})

test('格内输入支持回车、放弃和下限，不会把备题数改到每轮所需数量以下', async () => {
  const user = userEvent.setup()
  const state = fixture()
  render(<PracticeDrawPlan view="matrix" {...state} />)
  const input = screen.getByLabelText('while 循环 单选题数量')
  await user.click(input)
  await user.keyboard('7{Escape}')
  expect(input).toHaveValue('4')
  expect(state.onGoalRequirements).not.toHaveBeenCalled()
  await user.click(input)
  await user.keyboard('12{Enter}')
  expect(state.onGoalRequirements.mock.lastCall[1].pool_by_kind).toEqual({ single_choice: 12 })
  await user.click(input)
  await user.keyboard('0{Tab}')
  expect(state.onGoalRequirements.mock.lastCall[1].pool_by_kind).toEqual({ single_choice: 2 })
})

test('试抽只为已有题编号，翻到下一题后显示答案不跳回第一题', async () => {
  const user = userEvent.setup()
  const state = fixture()
  state.sample.unshift({ kpId: 51, question: null })
  state.rows[0].base = 3
  const { rerender } = render(<PracticeDrawPlan view="round" {...state} />)
  expect(screen.getByText('抽到 2 道，还差 1 道')).toBeVisible()
  await user.click(button('下一题'))
  rerender(<PracticeDrawPlan view="round" {...state} showAnswers />)
  expect(screen.getByText('乙题 的答案')).toBeVisible()
  expect(button('下一题')).toBeDisabled()
  await user.click(button('第 1 题'))
  expect(screen.getByText('甲题 的答案')).toBeVisible()
  expect(screen.getByText('乙题 的答案')).not.toBeVisible()
  await user.click(button('隐藏答案'))
  expect(state.onShowAnswers).toHaveBeenCalledWith(false)
})

test('矩阵是唯一主面板，设置和试抽均可直接返回', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const { rerender } = render(<PracticeDrawPlan view="matrix" {...state} />)
  expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '题型分布' })).toBeVisible()
  for (const [name, view] of [
    ['详细设置', 'settings'],
    ['试抽一轮', 'round'],
  ]) {
    await user.click(button(name))
    expect(state.onView).toHaveBeenLastCalledWith(view)
    rerender(<PracticeDrawPlan view={view} {...state} />)
    await user.click(button('返回题型分布'))
    expect(state.onView).toHaveBeenLastCalledWith('matrix')
    rerender(<PracticeDrawPlan view="matrix" {...state} />)
  }
})

test('按知识点指定最少题数时自动补足题池，不超过每轮题量', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const { goal } = state.rows[0]
  const { rerender } = render(<PracticeDrawPlan view="settings" {...state} />)
  const input = screen.getByLabelText('while 循环 多选题每轮必抽')
  await user.click(input)
  await user.keyboard('9{Enter}')
  expect(state.onGoalRequirements).toHaveBeenLastCalledWith(goal, {
    ...goal,
    by_kind: { multiple_choice: 2 },
    pool_by_kind: { single_choice: 4, multiple_choice: 2 },
  })
  state.rows[0].goal = state.onGoalRequirements.mock.lastCall[1]
  rerender(<PracticeDrawPlan view="settings" {...state} />)
  expect(button('增加 while 循环 单选题每轮必抽')).toBeDisabled()
  await user.click(button('恢复随机'))
  expect(state.onGoalRequirements.mock.lastCall[1].by_kind).toEqual({})
  await user.click(button('while 循环 题型设置'))
  await waitFor(() =>
    expect(screen.queryByRole('group', { name: 'while 循环 题型分布' })).not.toBeInTheDocument(),
  )
  await user.click(button('while 循环 题型设置'))
  expect(screen.getByText('备题数量')).toBeVisible()
})

test('详细设置和主矩阵双向联动，调整备题时保留必抽和每轮数量', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const row = state.rows[0]
  row.goal.by_kind = { single_choice: 1 }
  const { rerender } = render(<PracticeDrawPlan view="settings" {...state} />)
  function applyChange(view) {
    row.goal = state.onGoalRequirements.mock.lastCall[1]
    row.need = Object.values(row.goal.pool_by_kind).reduce((sum, n) => sum + n, 0)
    row.goal.reserve = row.buffer = row.need - row.base
    rerender(<PracticeDrawPlan view={view} {...state} />)
  }
  await user.click(button('增加 while 循环 多选题'))
  applyChange('matrix')
  expect(screen.getByLabelText('while 循环 多选题数量')).toHaveValue('1')
  expect(screen.getByRole('status')).toHaveTextContent('共备 5 道')
  await user.click(screen.getByLabelText('while 循环 单选题数量'))
  await user.keyboard('0{Enter}')
  applyChange('settings')
  expect(screen.getByLabelText('while 循环 单选题数量')).toHaveValue('1')
  expect(screen.getByLabelText('while 循环 单选题每轮必抽')).toHaveValue('1')
  expect(screen.getByLabelText('while 循环 每轮题数')).toHaveValue('2')
  expect(button('减少 while 循环 单选题')).toBeDisabled()
  expect(button('增加 while 循环 每轮题数')).toBeDisabled()
  expect(state.onAdjustKpFillCount).not.toHaveBeenCalled()
  rerender(<PracticeDrawPlan view="settings" {...state} locked />)
  expect(button('增加 while 循环 单选题')).toBeDisabled()
  expect(button('增加 while 循环 判断题每轮必抽')).toBeDisabled()
  expect(button('增加 while 循环 补题数')).toBeDisabled()
})

test('不限题型的旧计划可以按题型分配，保留原有总量、必抽和上限', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const row = state.rows[0]
  row.base = row.goal.total = 20
  row.buffer = row.goal.reserve = 40
  row.need = 60
  row.goal.by_kind = { single_choice: 20 }
  delete row.goal.pool_by_kind
  render(<PracticeDrawPlan view="settings" {...state} />)
  expect(state.onGoalRequirements).not.toHaveBeenCalled()
  expect(screen.getByLabelText('while 循环 备用题数')).toHaveValue('40')
  await user.click(button('按题型分配'))
  const target = state.onGoalRequirements.mock.lastCall[1]
  expect(target.by_kind).toEqual({ single_choice: 20 })
  expect(target.pool_by_kind.single_choice).toBe(20)
  expect(Math.max(...Object.values(target.pool_by_kind))).toBeLessThanOrEqual(20)
  expect(Object.values(target.pool_by_kind).reduce((sum, n) => sum + n, 0)).toBe(60)
})

test('可关闭知识点并从空方案重新选择，锁定时无法更改', async () => {
  const user = userEvent.setup()
  const state = fixture()
  const { rerender } = render(<PracticeDrawPlan view="settings" {...state} />)
  await user.click(screen.getByRole('checkbox', { name: 'while 循环' }))
  expect(state.onToggleKp).toHaveBeenCalledWith(51, false)
  state.rows[0].enabled = false
  rerender(<PracticeDrawPlan view="matrix" {...state} />)
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
  await user.click(button('选择知识点'))
  expect(state.onView).toHaveBeenCalledWith('settings')
  rerender(<PracticeDrawPlan view="settings" {...state} />)
  await user.click(button('全选'))
  expect(state.onSelectAllKps).toHaveBeenCalledTimes(1)
  rerender(<PracticeDrawPlan view="settings" {...state} locked />)
  expect(button('全选')).toBeDisabled()
  expect(screen.getByRole('checkbox', { name: 'while 循环' })).toHaveAttribute('aria-disabled', 'true')
})

test('试抽无题时显示下一步提示，重抽时回到首题', async () => {
  const user = userEvent.setup()
  const state = fixture()
  state.rows[0].pt.ready_total = 3
  const { rerender } = render(<PracticeDrawPlan view="round" {...state} sample={[]} />)
  expect(screen.getByText('还没有可抽取的题目')).toBeVisible()
  expect(screen.queryByText('显示答案')).not.toBeInTheDocument()
  rerender(<PracticeDrawPlan view="round" {...state} roundKey={1} />)
  await user.click(button('第 2 题'))
  await user.click(button('重新抽一轮'))
  expect(state.onRedraw).toHaveBeenCalledTimes(1)
  rerender(<PracticeDrawPlan view="round" {...state} roundKey={2} />)
  expect(button('上一题')).toBeDisabled()
})
