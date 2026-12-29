/* global URL, window, Request, location, Response */
// Only the question-demo entry installs this local transport. No request falls through to a live server.
import {
  candidate,
  inventory,
  allocate,
  preview,
  candidatesFor,
} from '../../demos/question-studio/activity-data.mjs'
import { exercisePages, exerciseService } from './lesson-pages.mjs'
import { narrationService } from './narration.mjs'
import { points, pointIds } from '../../demos/question-studio/model.mjs'

const course = {
  id: 7,
  teacher_id: 8,
  teacher_name: '陈老师',
  package_id: 'loops',
  name: 'Python 程序设计与人工智能应用',
  package_version: '1',
  revision: 1,
}
const user = { id: 8, student_id: 'T008', name: '陈老师', role: 'teacher', must_change_password: false }
const room = {
  id: 23,
  course_id: 7,
  teacher_id: 8,
  teacher_name: '陈老师',
  name: '计算机科学 1 班',
  status: 'active',
}
const chapters = [
  { id: 5, order_index: 5, title: '第五章：循环结构', owner_id: 8, boss_star_threshold: null },
]
const deck = {
  id: 8,
  kind: 'presentation',
  title: '循环结构.pptx',
  pages: 32,
  page_count: 32,
  status: 'ready',
  chapter_ids: [5],
  owner_id: 8,
  has_file: false,
  stable_id: 'loop-deck',
}
const info = pointIds(5).map((id) => ({
  id,
  stable_id: 'point-' + id,
  title: points[id][0],
  chapter_id: 5,
  brief: points[id][2],
  section: '',
  sources: [{ material_id: deck.id, material_title: deck.title, pages: [points[id][1]] }],
}))
export function catalog(db) {
  return [...db.bank, ...db.drafts]
    .filter((q) => Math.floor(q.p / 10) === 5)
    .map((q) => {
      const used = db.activities.filter((a) => a.published && a.question_ids.includes(q.id))
      return candidate({
        ...q,
        inSlide: db.inserted.includes(q.id),
        inExam: q.inExam || used.some((a) => a.kind === 'assessment'),
        inPractice: q.inPractice || used.some((a) => a.kind === 'practice'),
      })
    })
}
export function service(db, route, method, body) {
  const url = new URL(route, 'http://localhost')
  const p = url.pathname.replace(/^\/api/, '').replace(/^\/teacher\/courses\/7\//, '/teacher/')
  const param = (k) => url.searchParams.get(k)
  if (p === '/teacher/voices') return { voices: [], capabilities: { available: false, system_voices: [] } }
  const material = p.match(/^\/teacher\/materials\/8\/(narrations|inserted-pages)(\/.*)?$/)
  if (material) {
    const request = material[1] === 'narrations' ? narrationService : exerciseService
    return request(db, material[2] || '', method, body, param)
  }
  const all = catalog(db)
  const knowledge = info.map((pt) => ({
    ...pt,
    question_count: all.filter((q) => q.knowledge_point_ids.includes(pt.id)).length,
  }))
  const c = { ...chapters[0], points: knowledge, materials: [deck], stable_id: 'loops' }
  const resources = {
    chapters,
    activities: db.activities,
    knowledge_points: knowledge,
    points: knowledge,
    materials: [deck],
    questions: all,
    version: 1,
    revision: 1,
  }
  if (method === 'POST' && p.endsWith('activity-assembly/plan')) return allocate(body)
  if (method === 'POST' && p.endsWith('activity-assembly/preview')) return preview(all, body)
  if (method === 'POST' && p.endsWith('activity-assembly/candidates'))
    return {
      candidates: candidatesFor(all, body).filter(
        (q) =>
          q.status === 'ready' &&
          !(body.exclude_question_ids || []).includes(q.id) &&
          (q.kind === body.slot || q.slot === body.slot),
      ),
    }
  if (method === 'POST' && p.endsWith('activity-assembly/drafts')) {
    const items = candidatesFor(all, body).filter((q) => q.status === 'draft')
    return { items, total: items.length }
  }
  if (method !== 'GET') return
  if (p.startsWith('/creation/notices/')) return []
  if (p === '/auth/me') return user
  if (p === '/teacher/courses') return [course]
  if (p === '/classrooms' || p.endsWith('/classrooms')) return [room]
  if (p === '/teacher/catalog') return resources
  if (p === '/teacher/materials') return [deck]
  if (p === '/teacher/course-studio/knowledge') return { chapters: [c] }
  // Only the four selected pages need narration review in this sample deck.
  const scripts = db.scripts?.find((item) => item.id === deck.id)
  const awaiting =
    scripts && !scripts.approved ? scripts.pages.filter((p) => p.status !== 'accepted').length : 0
  const exercises = exercisePages(db)
  const tasks = [
    {
      material_id: deck.id,
      title: deck.title,
      kind: deck.kind,
      task_role: 'required',
      rule: { scope: 'all' },
      order_index: 0,
      page_count: deck.page_count,
      inline_exercise_count: exercises.length,
      inline_question_count: exercises.reduce((total, page) => total + page.questions.length, 0),
      has_inline_exercises: exercises.length > 0,
    },
  ]
  const videos = [
    {
      material_id: deck.id,
      title: deck.title,
      kind: deck.kind,
      status: deck.status,
      source_type: 'narrated_deck',
      chapter_ids: deck.chapter_ids,
      total_pages: deck.page_count,
      accepted_pages: deck.page_count - awaiting,
      playable_pages: 0,
      inserted_exercise_count: exercises.length,
      estimated_seconds: 0,
      size_bytes: 0,
      export: null,
      active_job: null,
      media_url: null,
    },
  ]
  if (p === '/teacher/course-studio/videos') return { items: videos, chapters, ffmpeg_available: false }
  if (p === '/teacher/preparation-summary') {
    const published = (kind) => db.activities.some((a) => a.kind === kind && a.published)
    const checks = {
      deck: true,
      script: awaiting === 0,
      audio: false,
      inserted: exercises.length > 0,
      practice: published('practice'),
      assessment: published('assessment'),
    }
    const done = Object.values(checks).filter(Boolean).length
    return {
      chapters: [
        {
          ...chapters[0],
          checks,
          done_count: done,
          percent: Math.round((done / 6) * 100),
          todo_count: 6 - done,
          todo_items: [],
          required_material_count: 1,
          optional_material_count: 0,
          required_practice_count: 0,
          optional_practice_count: 0,
          assessment_count: 0,
          knowledge_point_count: 4,
        },
      ],
      videos,
      material_tasks_by_chapter: { [chapters[0].id]: tasks },
      releases_by_classroom: {},
      draft_activity_count: db.activities.filter((a) => !a.published).length,
      failed_jobs: [],
      failed_job_count: 0,
      review_summary: { total: 0 },
      onboarding: { ready: true },
    }
  }
  if (p.endsWith('/synthesis/inbox')) return { running: [], history: [], active_count: 0, failed_keys: [] }
  if (p.endsWith('course-studio/assessment-counts'))
    return { question_count: db.drafts.length, exam_count: 0 }
  if (p.endsWith('course-studio/jobs')) return { jobs: [] }
  if (p.endsWith('course-graph/tasks')) return []
  if (p.endsWith('material-tasks')) return tasks
  if (p.endsWith('/activity-assembly/inventory'))
    return inventory(all, param('category'), param('difficulty'), param('assessment_only') === 'true')
  if (p.endsWith('/exercises/validate')) {
    const bank = all.filter(
      (q) => !param('status') || param('status') === 'all' || q.status === param('status'),
    )
    const basic = bank.filter((q) => ['single_choice', 'multiple_choice', 'boolean', 'fill'].includes(q.kind))
    const errors = basic
      .filter((q) => !q.prompt.trim() || q.answer.value == null)
      .map((q) => q.id + ' 题干或答案不完整')
    return {
      ok: !errors.length,
      total: basic.length,
      skipped_non_objective: bank.length - basic.length,
      errors,
      warnings: ['本地演示仅检查题干和答案，未连接学习通或文件导出服务。'],
    }
  }
  if (p.endsWith('question-candidates')) return all
  if (p.endsWith('question-previews')) {
    const ids = db.activities.find((a) => a.id === p.split('/').at(-2))?.question_ids || []
    return ids.map((id) => all.find((q) => q.id === id)).filter(Boolean)
  }
  if (p.includes('/questions/')) return all.find((q) => q.id === p.split('/').at(-1))
  if (p.endsWith('/questions')) {
    const size = Number(param('size')) || 10
    const page = Number(param('page')) || 1
    const items = all.filter((q) => {
      if (
        ['kind', 'status', 'difficulty', 'usage'].some(
          (k) => param(k) && param(k) !== 'all' && q[k] !== param(k),
        )
      )
        return false
      if (param('knowledge_point_id') && !q.knowledge_point_ids.includes(Number(param('knowledge_point_id'))))
        return false
      const search = param('search') || param('q') || ''
      return (q.prompt + q.title).toLowerCase().includes(search.trim().toLowerCase())
    })
    return {
      items: items.slice((page - 1) * size, page * size),
      total: items.length,
      page,
      size,
      page_size: size,
    }
  }
  if (p.includes('/inbox') || p.includes('notice') || p.includes('student-creation'))
    return {
      items: [],
      total: 0,
      unread_count: 0,
      count: 0,
      rows: [],
      pending: 0,
      unread: 0,
      questions: [],
      feedback: [],
    }
  if (p.includes('judge/service')) return { configured: false, available: false }
}
export function installTransport(getDb, importLocal, update) {
  const nativeFetch = window.fetch.bind(window)
  window.fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href)
    if (
      url.origin === location.origin &&
      !url.pathname.startsWith('/api/') &&
      (!init.method || init.method === 'GET')
    )
      return nativeFetch(input, init)
    let value
    if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
      if (
        init.method === 'POST' &&
        url.pathname === '/api/teacher/courses/7/questions/import-coding' &&
        importLocal
      ) {
        value = importLocal(body)
      } else if (
        update &&
        init.method &&
        init.method !== 'GET' &&
        url.pathname.startsWith('/api/teacher/courses/7/materials/8/')
      ) {
        try {
          update((db) => {
            value = service(db, url.href, init.method, body)
          })
        } catch (error) {
          return Response.json({ detail: error.message }, { status: 409 })
        }
      } else value = service(getDb(), url.href, init.method || 'GET', body)
    }
    if (value === undefined) {
      return Response.json({ detail: '当前预览仅演示本章配题、生成和审核流程。' }, { status: 404 })
    }
    return value instanceof Response ? value : Response.json(value)
  }
}
