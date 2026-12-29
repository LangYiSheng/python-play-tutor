import { beforeEach, expect, test } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { plan } from '../../demos/question-studio/model.mjs'
import { OtherPlan } from './other-plan'
import { read, resetDemo, update } from './store'
import { host, launchOther, startBatch } from './workflow.mjs'

const current = () => host(read())
const button = (name) => screen.getByRole('button', { name })
const amount = (kind) => screen.getByRole('spinbutton', { name: kind + '数量' })
async function quickPlan(user, name) {
  await user.click(button('快速配题'))
  await user.click(await screen.findByRole('menuitem', { name }))
}
beforeEach(() => resetDemo(true))

test('保留题型分布表带入的章节、知识点和数量，可键盘清空重填或调到零', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'bank', 40, { kind: 0 }))
  render(<OtherPlan />)
  expect(current().scope).toEqual([40])
  expect(button('条件表达式')).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('combobox', { name: '出题章节' })).not.toBeInTheDocument()
  expect(amount('单选')).toHaveValue(1)
  expect(screen.getAllByRole('spinbutton')).toHaveLength(1)
  await user.clear(amount('单选'))
  expect(amount('单选')).toHaveValue(null)
  await user.keyboard('12')
  expect(amount('单选')).toHaveValue(12)
  await user.click(button('增加单选'))
  expect(current().slots).toHaveLength(13)
  fireEvent.change(amount('单选'), { target: { value: '42' } })
  expect(amount('单选')).toHaveValue(30)
  expect(screen.getByText(/已调整为 30 道/)).toBeVisible()
  fireEvent.change(amount('单选'), { target: { value: '0' } })
  expect(amount('单选')).toHaveValue(0)
  await user.click(button('移除单选'))
  await user.click(button('添加多选'))
  expect(current().slots).toMatchObject([{ p: 40, k: 1 }])
})

test('切换方案、只选知识点与清空重置后，预览题数和生成题位一致', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'bank'))
  const { unmount } = render(<OtherPlan />)
  expect(screen.queryByText('基础巩固')).not.toBeInTheDocument()
  await quickPlan(user, /基础巩固/)
  expect(current().slots).toHaveLength(10)
  await user.click(button('只选循环嵌套'))
  expect(current().slots.every((s) => s.p === 53)).toBe(true)
  await user.click(button('清空'))
  expect(current().slots).toEqual([])
  await user.click(button('重置'))
  expect(current().slots).toHaveLength(6)
  await quickPlan(user, /编程练习/)
  unmount()
  update((d) => startBatch(d))
  expect(plan(current()).map((s) => s.k)).toEqual([7, 7, 8, 8, 9, 9])
  expect(plan(current()).map((s) => s.p)).toEqual([50, 51, 52, 53, 50, 51])
})

test('随堂批量插页只出四类基础客观题，重配时保留已有题', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'batch'))
  const ready = current().slots.filter((s) => s.ready)
  render(<OtherPlan />)
  await user.click(button('清空'))
  expect(current().slots).toEqual(ready)
  await user.click(button('快速配题'))
  expect(screen.queryByRole('menuitem', { name: /编程练习/ })).not.toBeInTheDocument()
  await user.click(await screen.findByRole('menuitem', { name: /随堂小测/ }))
  expect(current().slots.filter((s) => s.ready)).toEqual(ready)
  expect(current().slots.filter((s) => !s.ready)).toHaveLength(4)
})

test('可跨章全选、取消整章和勾选单个知识点，至少保留一个', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'bank'))
  render(<OtherPlan />)
  await user.click(button(/06.*列表与序列/))
  expect(current().scope).toEqual([50, 51, 52, 53, 60, 61])
  await user.click(button(/05.*循环结构/))
  expect(current().scope).toEqual([60, 61])
  await user.click(screen.getByRole('checkbox', { name: '列表索引' }))
  expect(current().slots.every((s) => s.p === 61)).toBe(true)
  await user.click(screen.getByRole('checkbox', { name: '切片操作' }))
  expect(screen.getByText('至少保留一个知识点。')).toBeVisible()
  expect(current().scope).toEqual([61])
})

test('仅展开章节不改范围，跨章勾选保留其他章节，支持一键只选', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'bank', 51, { kind: 2 }))
  render(<OtherPlan />)
  await user.click(button('展开分支结构'))
  expect(current().scope).toEqual([51])
  await user.click(screen.getByRole('checkbox', { name: '多分支选择' }))
  expect(current().scope).toEqual([41, 51])
  expect(screen.getByText(/1 个知识点还没配题/)).toBeVisible()
  expect(current().slots).toMatchObject([{ p: 41, k: 2 }])
  await user.click(screen.getByRole('checkbox', { name: '条件表达式' }))
  expect(current().scope).toEqual([40, 41, 51])
  await user.click(button('只选条件表达式'))
  expect(current().scope).toEqual([40])
  await user.click(button('收起分支结构'))
  expect(screen.queryByRole('button', { name: '条件表达式' })).not.toBeInTheDocument()
  expect(current().scope).toEqual([40])
})

test('跨章按题型均分，手调后保留其他格子和单题要求，生成时沿用矩阵中的分配', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'bank', 51, { kind: 2 }))
  render(<OtherPlan />)
  await user.click(button(/04.*分支结构/))
  await user.click(button(/06.*列表与序列/))
  expect(current().scope).toEqual([40, 41, 51, 60, 61])
  await user.click(button('增加 切片操作 判断'))
  await user.click(button('增加 切片操作 判断'))
  update((db, t, w) => {
    w.slots.find((s) => s.p === 61).note = '保留本题要求'
  })
  await user.click(button('添加单选'))
  await user.click(button('增加单选'))
  expect(current().slots.filter((s) => s.p === 61)).toHaveLength(2)
  expect(current().slots.find((s) => s.p === 61).note).toBe('保留本题要求')
  await user.click(button('重新均分'))
  expect(current().slots.map((s) => s.p)).toEqual([40, 41, 51, 60, 61])
  await user.click(button('增加 切片操作 单选'))
  await user.click(button('循环嵌套'))
  expect(current().slots.some((s) => s.p === 53)).toBe(false)
  const expected = current().slots.map((s) => [s.p, s.k])
  expect(expected).toEqual([
    [40, 0],
    [41, 0],
    [61, 0],
    [51, 2],
    [60, 2],
    [61, 2],
  ])
  update((d) => startBatch(d))
  expect(plan(current()).map((s) => [s.p, s.k])).toEqual(expected)
})

test('单页随堂练习切换知识点时同步插入页', async () => {
  const user = userEvent.setup()
  update((d) => launchOther(d, 'single', 50))
  render(<OtherPlan />)
  await user.click(button('while 循环'))
  expect(current().slide).toBe(18)
  expect(current().scope).toEqual([51])
  expect(current().slots.every((s) => s.p === 51)).toBe(true)
})
