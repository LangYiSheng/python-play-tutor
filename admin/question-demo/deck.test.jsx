import { beforeEach, expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { buildQuestion, pending } from '../../demos/question-studio/model.mjs'
import { TryLesson } from './try-lesson'
import { read, resetDemo, update } from './store'
import { service } from './service.mjs'
import { placeLesson } from './lesson-pages.mjs'
import { initial, host, launchOther, startBatch, run, tick, approveAndStore } from './workflow.mjs'

const button = (name) => screen.getByRole('button', { name })
const material = '/api/teacher/courses/7/materials/8/'
const slides = material + 'narrations'
const exercises = material + 'inserted-pages'
beforeEach(() => resetDemo(true))

test('精编工作区使用原页码，保存讲稿后可继续整份审核', async () => {
  const db = initial()
  const deck = () => service(db, slides, 'GET')
  expect(deck().pages.map((p) => p.page_no)).toEqual([12, 18, 24, 29])
  expect(deck().original_page_count).toBe(32)
  const image = service(db, slides + '/12/page-image', 'GET')
  expect(image.headers.get('Content-Type')).toMatch(/^image\/svg\+xml/)
  expect(await image.text()).toContain('<svg')
  service(db, slides + '/12', 'PUT', { text: '请观察执行顺序。' })
  expect(deck().pages[0].narration.text).toBe('请观察执行顺序。')
  service(db, slides + '/accept-batch', 'POST', {})
  expect(deck().coverage.accepted).toBe(4)
  service(db, slides + '/12', 'PUT', { text: '看看起点和终点。' })
  expect(deck().coverage.draft).toBe(1)
  expect(deck().coverage.accepted).toBe(3)
})

const draft = {
  insertedPageId: null,
  afterPageNo: 24,
  title: '跳过还是退出',
  knowledgePointId: 52,
  reviewPageNo: 18,
  existingQuestionIds: [],
}
test('从原随堂面板生成全新题，带回当前标题、复习页和手选题，删除插页保留题库', () => {
  const db = initial()
  const chosen = service(db, exercises + '/candidate-questions?knowledge_point_id=50', 'GET').items[0].id
  const prior = db.bank.map((q) => q.id)
  launchOther(db, 'single', 52, { draft: { ...draft, existingQuestionIds: [chosen] } })
  const w = host(db)
  expect(w.allNew).toBe(true)
  expect(w.slots[0].ready).toBeFalsy()
  startBatch(db)
  run(db)
  for (let i = 0; i < 30 && w.running; i++) tick(db)
  expect(db.inserted).toHaveLength(0)
  pending(w)[0].q.risk = false
  expect(approveAndStore(db, w.batch)).toBe(1)
  const item = service(db, exercises, 'GET').items[0]
  expect(item).toMatchObject({
    after_page_no: 24,
    review_page_no: 18,
    knowledge_point_id: 52,
    title: draft.title,
  })
  expect(item.config.question_ids).toHaveLength(2)
  const [first, second] = item.config.question_ids
  expect(first).toBe(chosen)
  expect(prior).not.toContain(second)
  expect(db.lessonResult.pageId).toBe(24)
  service(db, exercises + '/24', 'PUT', { ...item, config: { question_ids: [second, first] } })
  expect(db.inserted).toEqual([second, first])
  service(db, exercises + '/24', 'DELETE')
  expect(db.inserted).toEqual([])
  expect(db.bank).toHaveLength(prior.length + 1)
})

test('暂存中的任务不能覆盖教师后来保存的随堂标题或重复创建插页', () => {
  const db = initial()
  const [first, second] = service(db, exercises + '/candidate-questions', 'GET').items
  const item = service(db, exercises, 'POST', {
    after_page_no: 24,
    title: draft.title,
    review_page_no: 18,
    knowledge_point_id: 52,
    config: { question_ids: [first.id] },
  })
  expect(() => service(db, exercises, 'POST', item)).toThrow(/已有随堂练习/)
  launchOther(db, 'single', 52, {
    draft: { ...draft, insertedPageId: item.id, existingQuestionIds: [first.id] },
  })
  service(db, exercises + '/24', 'PUT', { ...item, title: '重新命名' })
  expect(placeLesson(db, host(db), [second.id])).toBe(0)
  expect(service(db, exercises, 'GET').items[0].title).toBe('重新命名')
  expect(db.inserted).toEqual([first.id])
})

test('课件内试做可核对填空和选择题，不修改原题', async () => {
  const user = userEvent.setup()
  update((db) => {
    db.bank = [3, 0].map((k) => ({
      ...buildQuestion({ p: 50, k }),
      id: 'Q' + k,
      approved: true,
      use: '通用',
    }))
  })
  const bank = structuredClone(read().bank)
  const view = render(<TryLesson id="Q3" />)
  await user.click(button('试做'))
  const blank = await screen.findByRole('textbox', { name: '试填答案' })
  await user.type(blank, '99x')
  await user.click(button('核对答案'))
  expect(screen.getByText('回答有误')).toBeVisible()
  await user.clear(blank)
  await user.type(blank, String(bank[0].answer))
  await user.click(button('核对答案'))
  expect(screen.getByText('回答正确')).toBeVisible()
  view.unmount()
  render(<TryLesson id="Q0" />)
  await user.click(button('试做'))
  expect(screen.queryByText('回答正确')).toBeNull()
  await user.click(await screen.findByText(bank[1].answer, { selector: 'button.wf-choice' }))
  await user.click(button('核对答案'))
  expect(screen.getByText('回答正确')).toBeVisible()
  expect(read().bank).toEqual(bank)
})
