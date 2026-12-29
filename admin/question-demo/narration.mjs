/* global Response */
import { points } from '../../demos/question-studio/model.mjs'

// Same sample pages in the courseware reader and the prompt editor.
export const examples = {
  50: ['for i in range(1, 5):\n    print(i)', ['1', '2', '3', '4', '5'], '不取终点'],
  51: ['n = 3\nwhile n > 0:\n    n -= 1', ['3', '2', '1', '0'], '条件为假时停止'],
  52: [
    'for i in range(5):\n    if i == 2:\n        continue\n    print(i)',
    ['0', '1', '2', '3', '4'],
    '跳过本轮',
  ],
  53: [
    'for row in range(3):\n    for seat in range(4):\n        print(row, seat)',
    Array(12).fill(''),
    '3 行 × 4 列',
  ],
}

// Local fixtures for the native thumbnail rail, preview and script editor.
// The SVG contains only the four bundled slides, never teacher-edited text.
function slideImage(p) {
  const [title, no, text] = points[p]
  const [code, items, note] = examples[p]
  const source = code
    .split('\n')
    .map((line, i) => `<text x="94" y="${406 + i * 43}">${line.replaceAll('<', '&lt;')}</text>`)
    .join('')
  const diagram = items
    .map((n, i) => {
      const skip = (p === 50 && i === 4) || (p === 52 && i === 2)
      return `<g transform="translate(${751 + (i % (p === 53 ? 4 : 5)) * 82} ${p === 53 ? 344 + Math.floor(i / 4) * 78 : 405})">
      <rect width="70" height="64" rx="9" fill="${skip ? '#eff1f5' : '#d3efeb'}"/>
      <text x="35" y="44" text-anchor="middle" fill="${skip ? '#79879b' : '#08716c'}">${n}</text></g>`
    })
    .join('')
  const body = Array.from(text).reduce(
    (lines, ch) => {
      if (lines.at(-1).replace(/[^\x20-\x7E]/g, 'aa').length > 67) lines.push('')
      lines[lines.length - 1] += ch
      return lines
    },
    [''],
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <rect width="1280" height="720" fill="#fff"/>
    <g font-family="Microsoft YaHei, sans-serif" font-size="28" fill="#1b3348">
    <g fill="#0e716b"><rect x="64" y="50" width="60" height="46" rx="8"/><text x="77" y="84" fill="white">05</text><text x="141" y="84">循环结构</text></g>
    <text x="1210" y="84" fill="#728297" text-anchor="end">Python 程序设计</text>
    <text x="64" y="196" font-family="Georgia, SimSun, serif" font-weight="bold" font-size="64">${title}</text>
    ${body.map((l, i) => `<text x="64" y="${263 + 42 * i}">${l}</text>`).join('')}
    <rect x="64" y="346" width="652" height="256" rx="16" fill="#f1f5fa"/>
    <g font-family="Consolas, monospace" font-size="28" xml:space="preserve">${source}</g>
    <g font-size="32">${diagram}</g><text x="${p === 53 ? 905 : 948}" y="${p === 53 ? 614 : 528}" text-anchor="middle" fill="#0e716b">${note}</text>
    <text x="1210" y="668" font-size="24" text-anchor="end" fill="#728297">${no} / 32</text></g></svg>`
}

function narrationPage(deck, page) {
  const [title, , text] = points[page.p]
  const raw = text + '\n' + examples[page.p][0]
  return {
    page_no: page.page,
    title,
    has_text: true,
    source_chars: raw.length,
    source_text: raw,
    raw_text: raw,
    digest: {
      title,
      topic: title,
      tags: [title],
      text,
      status: 'ready',
      source: 'local',
      image_state: 'ready',
      model: '',
      ...page.digest,
    },
    narration: {
      text: page.text,
      target_seconds: 30,
      status: deck.approved ? 'accepted' : page.status || 'draft',
      source: 'local',
      model: '',
      image_used: false,
      anchors: [],
      edited_by_teacher: !!page.edited,
      reviewed_at: null,
      stale_reason: null,
    },
  }
}
export function narrationService(db, route, method, body) {
  const deck = db.scripts[0]
  const pages = deck.pages.map((p) => narrationPage(deck, p))
  if (route === '' && method === 'GET') {
    const count = (s) => pages.filter((p) => p.narration.status === s).length
    // Page numbers in the sample are the original slide numbers.
    return {
      material_id: deck.id,
      title: deck.title,
      pages,
      original_page_count: 32,
      coverage: {
        pages: pages.length,
        covered: pages.length,
        missing: 0,
        draft: count('draft'),
        accepted: count('accepted'),
        rejected: count('rejected'),
        unavailable: 0,
        stale: 0,
      },
    }
  }
  if (route === '/quota' && method === 'GET') return { available: false, used_today: 0, daily_limit: 0 }
  if (route === '/job' && method === 'GET')
    return {
      running: false,
      queued: false,
      status: 'idle',
      done: 0,
      total: 0,
      message: '',
      failed: [],
      started_at: null,
    }
  if (route === '/audio' && method === 'GET')
    return {
      available: false,
      voice: '',
      voice_name: '',
      model: '',
      pages: pages.map(({ page_no }) => ({ page_no, ready: false, status: 'missing', seconds: null })),
    }
  if (method === 'POST' && route === '/accept-batch') {
    const accepted = []
    if (!deck.approved)
      for (const p of deck.pages) {
        if (
          p.page < (body.first_page ?? 1) ||
          p.page > (body.last_page ?? 32) ||
          !p.text.trim() ||
          (p.status && p.status !== 'draft')
        )
          continue
        p.status = 'accepted'
        accepted.push(p.page)
      }
    if (accepted.length) {
      deck.approved = deck.pages.every((p) => p.status === 'accepted')
      db.revision++
    }
    return { accepted, count: accepted.length }
  }
  const [, no, action] = route.split('/')
  const page = deck.pages.find((p) => p.page === Number(no))
  if (!page) return
  if (method === 'GET' && action === 'page-image')
    return new Response(slideImage(page.p), { headers: { 'Content-Type': 'image/svg+xml;charset=utf-8' } })
  if (method === 'PUT' && action === 'content') {
    page.digest = { ...page.digest, ...body }
    return { ...narrationPage(deck, page).digest, page_no: page.page }
  }
  if (method === 'PUT' && !action && typeof body.text === 'string') {
    page.edited = true
    page.text = body.text
    page.status = 'draft'
  } else if (method === 'POST' && (action === 'accept' || action === 'reject')) {
    page.status = action === 'accept' ? 'accepted' : 'rejected'
  } else return
  if (deck.approved) for (const other of deck.pages) if (other !== page) other.status = 'accepted'
  deck.approved = deck.pages.every((p) => p.status === 'accepted')
  db.revision++
  return { page_no: page.page, status: page.status, text: page.text }
}
