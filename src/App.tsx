import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  Download,
  Layers,
  Monitor,
  NotebookPen,
  Play,
  Plus,
  Presentation,
  Settings2,
  Undo2,
  X,
} from 'lucide-react'
import logo from './logo.png'
import { Editor, type Panel } from './Editor'
import { Budget, Dialog, msg } from './shared'
import { Start, Plan, Themes } from './Plan'
import Training from './Training'
import { makeOutline, makeSlides } from './lib/generation'
import { balance, fitSpeech, recommendCount } from './lib/timing'
import { version, type History } from './lib/practice'
import { useBudget, online, loadDraft, saveDraft, mockCharge, complete, transcribe } from './lib/platform'
import type { Brief, Outline, Slide, Theme } from './lib/types'

type Project = {
  phase: 0 | 1 | 2 | 3
  brief: Brief
  source?: string
  outline: Outline[]
  slides: Slide[]
  theme: Theme | null
  extra: Record<string, string>
}
const empty: Project = {
  phase: 0,
  brief: { title: '', material: '', goal: '', audience: '', minutes: 5, pages: 'auto' },
  outline: [],
  slides: [],
  theme: null,
  extra: {},
}
const steps = ['填写材料', '确认大纲', '选择模板', '制作与试讲']
const totalPages = (b: Brief) => (b.pages === 'auto' ? recommendCount(b.minutes) : b.pages)
const signature = (b: Brief) => JSON.stringify(b)
function restore(text: string) {
  const obj = JSON.parse(text)
  const p = obj?.project
  if (
    obj?.version !== 1 ||
    !p?.brief ||
    typeof p.brief.material !== 'string' ||
    ![0, 1, 2, 3].includes(p.phase) ||
    !Array.isArray(p.slides) ||
    !Array.isArray(p.outline) ||
    (p.phase > 0 && !p.outline.length) ||
    (p.phase === 3 && !p.slides.length)
  )
    throw Error('草稿版本不兼容，已停止写入。')
  return obj as { project: Project; records: History; index: number }
}
export default function App() {
  const [project, set] = useState(empty)
  const [loadingTheme, setLoadingTheme] = useState(false)
  const { phase, brief, outline, slides, theme } = project
  const [index, select] = useState(0),
    [writing, write] = useState(false)
  const [records, record] = useState<History>({})
  const [panel, show] = useState<Panel>(null)
  const [training, train] = useState<boolean | null>(null)
  const [settings, budget] = useState(false),
    [fresh, create] = useState(false)
  const [ready, init] = useState(false),
    [unsaved, saveError] = useState(''),
    [notice, info] = useState(''),
    [status, setStatus] = useState('')
  const undo = useRef<Project[]>([]),
    pending = useRef(false),
    last = useRef({ key: '', at: 0 })
  const b = useBudget()
  const title = brief.title.trim() || brief.material.trim().split('\n')[0].slice(0, 36)
  const resume = project.source === signature(brief) && outline.length > 0
  useEffect(() => {
    void loadDraft()
      .then((raw) => {
        if (raw) {
          const prior = restore(raw)
          set(prior.project)
          record(prior.records)
          select(Math.min(prior.index || 0, Math.max(0, prior.project.slides.length - 1)))
        }
        init(true)
      })
      .catch((e) => saveError(msg(e)))
  }, [])
  useEffect(() => {
    if (!ready) return
    const persist = () => {
      void saveDraft(JSON.stringify({ version: 1, project, records, index }))
        .then(() => saveError(''))
        .catch((e) => saveError('草稿未保存。' + msg(e)))
    }
    if (!online) {
      persist()
      return
    }
    const id = setTimeout(persist, 450)
    const flush = () => {
      clearTimeout(id)
      persist()
    }
    window.addEventListener('pagehide', flush)
    return () => {
      clearTimeout(id)
      window.removeEventListener('pagehide', flush)
    }
  }, [project, records, index, ready])
  useEffect(() => {
    window.scrollTo(0, 0)
    write(false)
  }, [phase])
  useEffect(() => {
    if (notice.startsWith('已生成') || notice === '已撤销上一步。') {
      const id = setTimeout(() => info(''), 2600)
      return () => clearTimeout(id)
    }
  }, [notice])
  function commit(patch: Partial<Project>, key = '') {
    const now = Date.now()
    if (!key || key !== last.current.key || now - last.current.at > 800)
      undo.current = [...undo.current.slice(-39), project]
    last.current = { key, at: now }
    set({ ...project, ...patch })
    info('')
  }
  function revert() {
    const prior = undo.current.pop()
    if (!prior) return
    set(prior)
    select(Math.max(0, Math.min(index, prior.slides.length - 1)))
    last.current.key = ''
    info('已撤销上一步。')
  }
  async function generate(stage: 'outline' | 'slides') {
    if (pending.current) return
    pending.current = true
    setStatus(stage === 'outline' ? '正在整理大纲…' : '正在制作页面和讲稿…')
    info('')
    try {
      const generateWith = online ? complete : undefined
      if (stage === 'outline') {
        if (!brief.material.trim() && !brief.title.trim()) throw Error('请填写主题或材料。')
        if (!online) mockCharge(stage, Math.ceil(brief.material.length / 2) + 300 + totalPages(brief) * 95)
        const plan = balance(await makeOutline(brief, generateWith), brief.minutes)
        commit({ outline: plan, phase: 1, source: signature(brief), slides: [], extra: {} })
        undo.current = []
        record({})
      } else {
        if (!online) mockCharge(stage, 800 + outline.length * 280 + Math.ceil(brief.material.length / 2))
        let review = ''
        const full = await makeSlides(brief, outline, generateWith, (note) => {
          review = note
        })
        const extra = Object.fromEntries(full.map((p) => [p.id, p.extra]))
        commit({ phase: 3, slides: full.map((p) => fitSpeech(p, p.extra)), extra })
        if (review) info(review)
        undo.current = []
        select(0)
      }
    } catch (e) {
      info(msg(e))
    } finally {
      pending.current = false
      setStatus('')
    }
  }
  function edit(i: number, patch: Partial<Slide>) {
    const p = slides[i]
    const extra = patch.extra === undefined ? project.extra : { ...project.extra, [p.id]: patch.extra }
    commit(
      { slides: slides.map((s, j) => (j === i ? { ...s, ...patch } : s)), extra },
      'edit' + i + Object.keys(patch).join(),
    )
  }
  function reset() {
    try {
      b.reset()
      undo.current = []
      set({ ...empty })
      record({})
      select(0)
      create(false)
      show(null)
      info('')
    } catch (e) {
      create(false)
      info(msg(e))
    }
  }
  if (!ready)
    return (
      <main className="opening">
        <h2>{unsaved || '正在打开汇报…'}</h2>
        {unsaved && (
          <button className="btn" onClick={() => location.reload()}>
            重新打开
          </button>
        )}
      </main>
    )
  return (
    <>
      <div inert={!!status}>
        <header className={'appbar' + (phase === 3 ? ' editorbar' : '')}>
          <div className="brand">
            <img src={logo} alt="" />
            准点汇报{phase === 3 && <span title={title}>{title}</span>}
          </div>
          {phase < 3 ? (
            <nav className="steps">
              {steps.map((s, i) => (
                <div
                  key={s}
                  className={phase === i ? 'here' : i < phase ? 'past' : ''}
                  aria-current={phase === i ? 'step' : undefined}
                >
                  <i>{i < phase ? <Check /> : i + 1}</i>
                  {s}
                  {i < 3 && <ChevronRight />}
                </div>
              ))}
            </nav>
          ) : (
            <nav className="switch">
              <button aria-pressed={!writing} onClick={() => write(false)}>
                <Monitor />
                同屏试讲
              </button>
              <button aria-pressed={writing} onClick={() => write(true)}>
                <NotebookPen />
                改稿
              </button>
              <button onClick={() => train(true)}>
                <Presentation />
                模拟上台
              </button>
            </nav>
          )}
          <div className="actions main-tools">
            {phase === 3 && (
              <>
                <button className="btn ghost" onClick={() => show('template')}>
                  <Layers />
                  模板
                </button>
                <button className="btn ghost" onClick={() => show('timing')}>
                  <Clock3 />
                  {brief.minutes} 分钟
                </button>
              </>
            )}
            {undo.current.length > 0 && (
              <button className="icon" aria-label="撤销" title="撤销" onClick={revert}>
                <Undo2 />
              </button>
            )}
            {(title || phase > 0) && (
              <button className="icon" title="新建汇报" aria-label="新建汇报" onClick={() => create(true)}>
                <Plus />
              </button>
            )}
            <button
              className="btn ghost budget-btn"
              aria-label="项目用量"
              title="项目用量与预算"
              onClick={() => budget(true)}
            >
              <Settings2 />
              {phase < 3 ? (
                <span>
                  {online ? '项目用量' : '离线模拟'} · {b.outline + b.slides + b.feedback} 次
                </span>
              ) : (
                !online && <span>离线</span>
              )}
            </button>
            {phase === 3 && (
              <>
                <button className="btn all-trial" onClick={() => train(true)}>
                  <Play />
                  全稿试讲
                </button>
                <button className="btn primary" onClick={() => show('export')}>
                  <Download />
                  导出 PPTX
                </button>
              </>
            )}
          </div>
        </header>
        {unsaved && (
          <div className="warning" role="alert">
            {unsaved}
          </div>
        )}
        {phase === 0 && (
          <Start
            brief={brief}
            patch={(v) => commit({ brief: { ...brief, ...v } }, 'brief' + Object.keys(v).join())}
            go={() => void generate('outline')}
            resume={() => commit({ phase: 1 })}
            canResume={resume}
            report={info}
          />
        )}
        {phase === 1 && (
          <Plan
            brief={brief}
            pages={outline}
            update={(rows, minutes) => {
              const next = { ...brief, minutes: minutes ?? brief.minutes }
              const typed = rows.findIndex(
                (s, i) =>
                  s.id === outline[i]?.id && (s.title !== outline[i].title || s.point !== outline[i].point),
              )
              commit({ brief: next, outline: rows, source: signature(next) }, typed < 0 ? '' : 'row' + typed)
            }}
            report={info}
            back={() => commit({ phase: 0 })}
            next={() => commit({ phase: 2 })}
          />
        )}
        {phase === 2 && (
          <main className="picking">
            <div className="row">
              <h1 className="grow">选择模板</h1>
              <button className="btn ghost" onClick={() => commit({ phase: 1 })}>
                <ArrowLeft />
                返回大纲
              </button>
            </div>
            <Themes
              onBusy={setLoadingTheme}
              theme={theme}
              choose={(t) => commit({ theme: t })}
              pages={outline}
              report={info}
            />
            <div className="row start-action">
              <div className="grow">
                {brief.minutes} 分钟 · {outline.length} 页　
                <span className="note">
                  生成全部页面、讲稿和训练提示{online ? '，将使用 Anna 额度。' : '。'}
                </span>
              </div>
              <button className="btn primary" disabled={loadingTheme} onClick={() => void generate('slides')}>
                生成 PPT <ArrowRight />
              </button>
            </div>
          </main>
        )}
        {phase === 3 && (
          <Editor
            {...{
              slides,
              title,
              index,
              select,
              theme,
              records,
              writing,
              write,
              edit,
              show,
              panel,
              train,
              info,
            }}
            extra={project.extra}
            minutes={brief.minutes}
            setTime={(rows, minutes) => commit({ slides: rows, brief: { ...brief, minutes } })}
            setTheme={(t) => commit({ theme: t })}
          />
        )}
      </div>
      {notice && (
        <div className="toast" role="status">
          {notice}
          <button aria-label="关闭消息" className="icon" onClick={() => info('')}>
            <X />
          </button>
        </div>
      )}
      {status && (
        <div className="wait" role="status">
          {status}
        </div>
      )}
      {training !== null && (
        <Training
          slides={slides}
          startIndex={index}
          full={training}
          minutes={brief.minutes}
          theme={theme}
          online={online}
          rounds={b.rounds}
          complete={complete}
          transcribe={transcribe}
          onSettings={() => budget(true)}
          onClose={(i) => {
            select(i)
            train(null)
            write(false)
          }}
          onApply={edit}
          onRecord={(i, seconds) => {
            const id = slides[i].id
            record((old) => ({
              ...old,
              [id]: [...(old[id] || []).slice(-19), { version: version(slides[i]), seconds }],
            }))
          }}
        />
      )}
      {settings && <Budget close={() => budget(false)} />}
      {fresh && (
        <Dialog title="新建汇报？" close={() => create(false)}>
          <p>
            当前只保存一份草稿。新建后将替换这份草稿、试讲记录和项目用量统计，已扣的额度不会返还。请先导出需要保留的内容。
          </p>
          <div className="actions">
            <button className="btn" onClick={() => create(false)}>
              取消
            </button>
            <button className="btn primary" onClick={reset}>
              替换并新建
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
