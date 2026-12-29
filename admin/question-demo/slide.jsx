import { points } from '../../demos/question-studio/model.mjs'
import './slide.css'

import { examples } from './narration.mjs'

export function Slide({ p }) {
  const [title, number, excerpt] = points[p]
  const [sample, items, note] = examples[p]
  return (
    <div className="wf-slide-view">
      <article className="wf-ppt" aria-label={'课件预览，第 ' + number + ' 页'}>
        <header>
          <span>05</span> 循环结构 <small>Python 程序设计</small>
        </header>
        <h2>{title}</h2>
        <p>{excerpt}</p>
        <div className="wf-example">
          <pre>
            {sample
              .split(/\b(for|in|while|if|continue|range|print)\b/g)
              .map((part, i) => (i % 2 ? <em key={i}>{part}</em> : part))}
          </pre>
          <div className="wf-illustration">
            <div className={p === 53 ? 'is-grid' : ''}>
              {items.map((v, i) => (
                <i
                  key={i}
                  className={
                    (p === 50 && i === 4) || (p === 52 && i === 2)
                      ? 'is-skipped'
                      : p === 51 && i === 3
                        ? 'is-end'
                        : ''
                  }
                >
                  {v}
                </i>
              ))}
            </div>
            <span>{note}</span>
          </div>
        </div>
        <footer>{number} / 32</footer>
      </article>
    </div>
  )
}
