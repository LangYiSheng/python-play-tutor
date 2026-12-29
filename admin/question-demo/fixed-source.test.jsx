import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Preview } from './preview'
import { service } from './service.mjs'
import { live, read, update, resetDemo } from './store'
import { currentJobs, finishBatch, host, loadPreview, openActivity, resume, run, switchMode, task, tick } from './workflow.mjs'
import { plan } from '../../demos/question-studio/model.mjs'

beforeEach(() => {
  resetDemo(false)
  vi.stubGlobal('fetch', async (route, init = {}) => {
    const data = service(read(), route, init.method || 'GET', init.body ? JSON.parse(init.body) : {})
    return Response.json(data ?? {})
  })
})

afterEach(() => vi.unstubAllGlobals())

const button = (name) => screen.findByRole('button', { name })
const state = () => live.current.plan.state
const shape = (cells) => cells.map(({ slot, pointId }) => [slot, pointId])

test.each(['objective', 'programming', 'assessment'])(
  '%s 选择全新后重新智能分配，只在确认下一步后创建出题计划',
  async (kind) => {
    const user = userEvent.setup()
    update((db) => {
      openActivity(db, kind)
      if (kind === 'objective') switchMode(db, { mode: 'goals', selected: [] })
    })
    render(<Preview />)
    if (kind === 'programming') await user.click(await button('全部出新题'))
    await user.click(await button('AI 智能分配'))
    await waitFor(() => expect(state().fixedPlan.length).toBeGreaterThan(0))
    if (kind === 'programming') {
      expect(state().freshOnly).toBe(true)
      expect(state().selected).toEqual([])
      await user.click(await button('题库优先'))
    }
    const before = state()
    await user.click(await button('全部出新题'))
    expect(state().freshOnly).toBe(true)
    expect(shape(state().fixedPlan)).toEqual(shape(before.fixedPlan))
    expect(state().selected).toEqual([])
    await user.click(await button('题库优先'))
    expect(state().selected).toEqual(before.selected)
    await user.click(await button('全部出新题'))
    await user.click(await button('重新分配'))
    await waitFor(() => expect(live.current.plan.busy).toBe(false))
    expect(state().freshOnly).toBe(true)
    expect(state().selected).toEqual([])
    expect(live.current.plan.gaps).toBe(before.fixedPlan.length)
    expect(read().step).toBe(1)
    expect(host(read()).mode).toBe('')
    await user.click(await button(/^下一步/))
    expect(read().step).toBe(2)
    expect(host(read()).assembly.selected).toEqual([])
    expect(host(read()).assembly.freshOnly).toBe(true)
    expect(plan(task(read()))).toHaveLength(before.fixedPlan.length)
    expect(task(read()).running).toBeFalsy()

    // Complete a local sample without starting any live progress timers.
    const sample = structuredClone(read())
    run(sample)
    for (let i = 0; task(sample).running && i < 60; i++) tick(sample)
    expect(task(sample).mode).toBe('review')
    expect(host(sample).assembly.selected).toEqual([])
    for (const s of plan(task(sample))) {
      s.q.risk = false
      s.q.approved = true
    }
    finishBatch(sample)
    const { fixedPlan, selected } = host(sample).assembly
    expect(shape(fixedPlan)).toEqual(shape(before.fixedPlan))
    expect(selected).toHaveLength(fixedPlan.length)
    expect(selected.every((id) => !before.selected.includes(id))).toBe(true)
    expect(selected).toEqual(fixedPlan.map((cell) => cell.questionId))
  },
)

test('全新测验暂存后从待处理继续，保留题量并可恢复原有题库选择', async () => {
  const user = userEvent.setup()
  update((db) => openActivity(db, 'assessment'))
  render(<Preview />)
  await user.click(await button('AI 智能分配'))
  await waitFor(() => expect(state().fixedPlan.length).toBeGreaterThan(0))
  const before = state()
  const origin = host(read()).origin
  await user.click(await button('全部出新题'))
  await user.click(await button('暂存退出'))
  expect(read().step).toBe(0)
  const saved = loadPreview(JSON.parse(JSON.stringify(read())))
  const job = currentJobs(saved).find((row) => row.origin === origin)
  expect(job.assembly.freshOnly).toBe(true)
  expect(job.assembly.selected).toEqual([])
  update((db) => resume(db, job.origin))
  expect(await button('全部出新题')).toHaveAttribute('aria-pressed', 'true')
  await waitFor(() => expect(shape(state().fixedPlan)).toEqual(shape(before.fixedPlan)))
  expect(state().selected).toEqual([])
  await user.click(await button('题库优先'))
  expect(state().selected).toEqual(before.selected)
})
