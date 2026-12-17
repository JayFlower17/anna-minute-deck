import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Star,
  FileUp,
  LockKeyhole,
  LockKeyholeOpen,
  Plus,
  Trash2,
  Upload,
  Check,
} from 'lucide-react'
import { type Brief, type Theme, type Outline, type Slide, type Kind } from './lib/types'
import { fmt, balance, recommendCount } from './lib/timing'
import { sampleBrief } from './lib/generation'
import { loadTemplate } from './lib/template'
import { SlideView, labels, pad } from './SlideView'
import { TimeSummary, msg, Minutes } from './shared'
import { online } from './lib/platform'

const sample: Slide = {
  id: 'sample',
  locked: false,
  weight: 5,
  kind: 'data',
  sec: 55,
  source: [3],
  title: '新版首日激活率高出 6 个百分点',
  body: '两组各 500 名安卓新用户，新版比旧版多激活 30 人。',
  metrics: [
    { value: '36%', label: '旧版', detail: '180 人激活' },
    { value: '42%', label: '新版', detail: '210 人激活' },
  ],
  core: '',
  extra: '',
  key: '',
  point: '',
  check: '',
}
export function Start({
  brief,
  patch,
  go,
  resume,
  canResume,
  report,
}: {
  brief: Brief
  patch: (b: Partial<Brief>) => void
  go: () => void
  resume: () => void
  canResume: boolean
  report: (s: string) => void
}) {
  const pages = brief.pages === 'auto' ? recommendCount(brief.minutes) : brief.pages
  async function read(file: File) {
    if (file.size > 64000 || !/\.(txt|md|csv)$/i.test(file.name))
      return report('请选择小于 64 KB 的 TXT、MD 或 CSV 文件。')
    try {
      const text = (await file.text()).trim()
      if (!text || text.includes('\u0000') || text.includes('�'))
        return report('没有读到可用文字，请另存为 UTF-8 纯文本。')
      const material = [brief.material, text].filter(Boolean).join('\n')
      if (material.length > 12000) return report('合并后超过 12,000 字，请精简后再导入。')
      patch({ material })
    } catch {
      report('读取失败，请重新选择文件。')
    }
  }
  return (
    <main className="start">
      <section className="brief">
        <h1>做一份讲得完的 PPT。</h1>
        <label>
          汇报主题
          <input
            value={brief.title}
            maxLength={80}
            placeholder="例如，新用户引导改版评审"
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <div className="row">
          <label className="grow" htmlFor="source">
            参考材料
          </label>
          <label className="upload">
            <FileUp />
            导入文本
            <input
              type="file"
              accept=".txt,.md,.csv"
              aria-label="导入文本"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void read(f)
                e.target.value = ''
              }}
            />
          </label>
        </div>
        <div className="paste">
          <textarea
            id="source"
            maxLength={12000}
            value={brief.material}
            placeholder="粘贴工作记录、数据或已有讲稿。也可以只填主题。"
            onChange={(e) => patch({ material: e.target.value })}
          />
          <small>{brief.material.length.toLocaleString()} / 12,000</small>
        </div>
        <div className="fields">
          <label>
            讲给谁听
            <input
              maxLength={80}
              placeholder="例如，产品负责人"
              value={brief.audience}
              onChange={(e) => patch({ audience: e.target.value })}
            />
          </label>
          <label>
            希望听众做什么
            <input
              placeholder="例如，确认下一轮试点范围"
              maxLength={120}
              value={brief.goal}
              onChange={(e) => patch({ goal: e.target.value })}
            />
          </label>
        </div>
        <div className="fields">
          <label>
            汇报时长
            <Minutes value={brief.minutes} change={(minutes) => patch({ minutes })} />
          </label>
          <label>
            幻灯片页数
            <select
              value={brief.pages}
              onChange={(e) => patch({ pages: e.target.value === 'auto' ? 'auto' : +e.target.value })}
            >
              <option value="auto">自动 · 约 {recommendCount(brief.minutes)} 页</option>
              {Array.from({ length: 10 }, (_, i) => (
                <option value={i + 3} key={i}>
                  {i + 3} 页
                </option>
              ))}
            </select>
          </label>
        </div>
        {(brief.minutes * 54) / pages < 15 && (
          <div className="warn">平均每页不足 15 秒，建议合并次要页面。</div>
        )}
        <div className="row start-action">
          <div className="grow note">
            {online
              ? '生成会向 Anna 发送以上内容。'
              : !(brief.material.trim() || brief.title.trim())
                ? '主题和材料至少填一项。'
                : '本地模拟 · 先确认大纲与时长。'}
          </div>
          {canResume && (
            <button className="btn primary" onClick={resume}>
              回到大纲
            </button>
          )}
          {!canResume && (
            <button
              className="btn primary"
              disabled={!(brief.material.trim() || brief.title.trim())}
              onClick={go}
            >
              生成大纲 <ArrowRight />
            </button>
          )}
        </div>
      </section>
      <aside className="example">
        <div className="row">
          <h2 className="grow">示例汇报</h2>
          <span>3 分钟 · 5 页</span>
        </div>
        <div className="sample-img">
          <SlideView page={sample} theme={null} index={2} total={5} />
        </div>
        <h3>{sampleBrief.title}</h3>
        <div className="breakdown">
          {['提出决策', '介绍试验', '比较激活率', '说明局限', '申请试点'].map((s, i) => (
            <div key={s} className={'row' + (i === 2 ? ' selected' : '')}>
              <small>{pad(i + 1)}</small>
              <span>{s}</span>
              <div>
                <i style={{ width: [27, 51, 100, 47, 55][i] + '%' }} />
              </div>
              <b>{fmt([15, 28, 55, 26, 30][i])}</b>
            </div>
          ))}
        </div>
        <button
          className="btn"
          onClick={() => {
            patch(sampleBrief)
            window.scrollTo(0, 0)
          }}
        >
          载入示例材料 <ArrowLeft />
        </button>
      </aside>
    </main>
  )
}
type PlanProps = {
  brief: Brief
  pages: Outline[]
  update: (pages: Outline[], minutes?: number) => void
  report: (s: string) => void
  back: () => void
  next: () => void
}
export function Plan({ brief, pages, update, report, back, next }: PlanProps) {
  const { minutes } = brief
  const lines = brief.material
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  function apply(rows: Outline[], time = minutes, edit?: { index: number; sec: number }) {
    try {
      update(balance(rows, time, edit), time)
    } catch (e) {
      report(msg(e))
    }
  }
  function change(i: number, p: Partial<Outline>) {
    update(pages.map((row, j) => (i === j ? { ...row, ...p } : row)))
  }
  function focus(i: number) {
    const p = pages[i],
      weight = p.weight === 5 ? 3 : 5
    const sec = p.locked ? p.sec : Math.max(5, Math.round(p.sec * (weight === 5 ? 1.4 : 1 / 1.4)))
    const next = pages.map((r, j) => (j === i ? { ...r, weight } : r))
    if (p.locked) update(next)
    else apply(next, minutes, { index: i, sec })
  }
  function move(i: number, to: number) {
    const copy = pages.slice()
    copy.splice(to, 0, ...copy.splice(i, 1))
    update(copy)
  }
  const invalid = pages.some((p) => !p.title.trim() || !p.point.trim())
  return (
    <main className="planning">
      <section>
        <div className="row plan-title">
          <h1 className="grow">确认大纲</h1>
          <button className="btn ghost" onClick={back}>
            <ArrowLeft />
            修改材料
          </button>
        </div>
        <div className="plan-list">
          {pages.map((p, i) => (
            <div key={p.id} className="plan-line">
              <div className="order">
                {pad(i + 1)}
                <button
                  className="icon"
                  aria-label={'上移第' + (i + 1) + '页'}
                  disabled={!i}
                  onClick={() => move(i, i - 1)}
                >
                  <ChevronUp />
                </button>
                <button
                  className="icon"
                  aria-label={'下移第' + (i + 1) + '页'}
                  disabled={i === pages.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  <ChevronDown />
                </button>
              </div>
              <div className="point">
                <input
                  aria-label={'第' + (i + 1) + '页标题'}
                  maxLength={36}
                  value={p.title}
                  placeholder="页标题"
                  onChange={(e) => change(i, { title: e.target.value })}
                />
                <textarea
                  aria-label={'第' + (i + 1) + '页论点'}
                  maxLength={120}
                  rows={p.point.length > 42 ? 3 : 2}
                  value={p.point}
                  placeholder="这一页想让听众记住什么？"
                  onChange={(e) => change(i, { point: e.target.value.replace(/[\r\n]/g, '') })}
                />
                <div className="sources">
                  <button
                    className="star"
                    aria-pressed={p.weight === 5}
                    aria-label={'第' + (i + 1) + '页重点'}
                    onClick={() => focus(i)}
                  >
                    <Star size={14} fill={p.weight === 5 ? 'currentColor' : 'none'} />
                    {p.weight === 5 ? '重点页' : '设为重点'}
                  </button>
                  {lines.length > 0 && (
                    <details>
                      <summary>
                        {p.source.length ? '引用材料第 ' + p.source.join('、') + ' 段' : '选择引用材料'}
                      </summary>
                      {lines.map((s, j) => (
                        <label key={j}>
                          <input
                            type="checkbox"
                            checked={p.source.includes(j + 1)}
                            onChange={(e) =>
                              change(i, {
                                source: e.target.checked
                                  ? [...p.source, j + 1]
                                  : p.source.filter((n) => n !== j + 1),
                              })
                            }
                          />
                          {j + 1}. {s}
                        </label>
                      ))}
                    </details>
                  )}
                </div>
              </div>
              <div className="controls">
                <div className="row">
                  <input
                    type="number"
                    min={5}
                    step={1}
                    aria-label={'第' + (i + 1) + '页秒数'}
                    disabled={p.locked}
                    key={p.sec}
                    defaultValue={p.sec}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                    onBlur={(e) => {
                      if (+e.target.value !== p.sec) {
                        const sec = +e.target.value
                        e.target.value = String(p.sec)
                        apply(pages, minutes, { index: i, sec })
                      }
                    }}
                  />
                  秒
                  <button
                    className={'icon' + (p.locked ? ' active' : '')}
                    title={p.locked ? '解锁时长' : '锁定时长'}
                    aria-label={(p.locked ? '解锁' : '锁定') + '第' + (i + 1) + '页'}
                    onClick={() => change(i, { locked: !p.locked })}
                  >
                    {p.locked ? <LockKeyhole /> : <LockKeyholeOpen />}
                  </button>
                </div>
                <div className="row">
                  <select
                    aria-label={'第' + (i + 1) + '页类型'}
                    value={p.kind}
                    onChange={(e) => change(i, { kind: e.target.value as Kind })}
                  >
                    {Object.entries(labels).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <button
                    className="icon"
                    aria-label={'删除第' + (i + 1) + '页'}
                    disabled={pages.length === 3}
                    onClick={() => apply(pages.filter((_, j) => i !== j))}
                  >
                    <Trash2 />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        <button
          className="btn ghost"
          disabled={pages.length === 12}
          onClick={() =>
            apply([
              ...pages,
              {
                id: 'p' + Date.now(),
                title: '',
                point: '',
                source: [],
                weight: 2,
                kind: 'claim',
                locked: false,
                sec: Math.round((brief.minutes * 54) / (pages.length + 1)),
              },
            ])
          }
        >
          <Plus />
          添加一页
        </button>
      </section>
      <aside className="rail">
        <h2>{brief.title || brief.material.slice(0, 36)}</h2>
        <label>
          汇报时长
          <Minutes value={minutes} change={(v) => apply(pages, v)} />
        </label>
        <TimeSummary pages={pages} minutes={minutes} />
        <p className="note">点标题或论点直接修改。设为重点会增加讲述时间，锁定页的秒数保持不变。</p>
        {invalid && <p className="warn">补齐页标题和论点后即可确认。</p>}
        <button className="btn primary" disabled={invalid} onClick={next}>
          确认大纲，选模板 <ArrowRight />
        </button>
      </aside>
    </main>
  )
}
export function Themes({
  theme,
  choose,
  pages,
  report,
  onBusy,
}: {
  onBusy: (v: boolean) => void
  theme: Theme | null
  choose: (t: Theme | null) => void
  pages: Outline[]
  report: (s: string) => void
}) {
  const [file, setFile] = useState(theme)
  const [reading, setReading] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
      onBusy(false)
    },
    [onBusy],
  )
  const [index, setIndex] = useState(0)
  const page = pages[index]
  const preview: Slide =
    'body' in page
      ? (page as Slide)
      : { ...page, body: page.point, metrics: [], core: '', extra: '', check: '', key: '' }
  async function read(f: File) {
    setReading(true)
    onBusy(true)
    try {
      const style = await loadTemplate(f)
      if (alive.current) {
        setFile(style)
        choose(style)
      }
    } catch (e) {
      if (alive.current) report(msg(e))
    } finally {
      if (alive.current) {
        setReading(false)
        onBusy(false)
      }
    }
  }
  return (
    <div className="theme-grid">
      <section>
        <div className="paper">
          <SlideView page={preview} theme={theme} index={index} total={pages.length} />
        </div>
        <div className="row pages">
          {pages.map((p, i) => (
            <button
              key={p.id}
              className={'icon' + (index === i ? ' active' : '')}
              onClick={() => setIndex(i)}
            >
              {pad(i + 1)}
            </button>
          ))}
          <span className="note">{'body' in page ? '页面预览' : '大纲预览'}</span>
        </div>
      </section>
      <section>
        <button
          className={'theme-choice' + (!theme ? ' current' : '')}
          disabled={reading}
          onClick={() => choose(null)}
        >
          <span className="swatch"></span>
          <span className="grow">简洁科技</span>
          {!theme && <Check />}
        </button>
        {file && (
          <button
            className={'theme-choice' + (theme ? ' current' : '')}
            disabled={reading}
            onClick={() => choose(file)}
          >
            <span
              className="swatch"
              style={{ background: '#' + file.pages[0].bg, borderColor: '#' + file.pages[1].accent }}
            />
            <span className="grow">{file.name}</span>
            {theme && <Check />}
          </button>
        )}
        <label className="btn upload">
          <Upload />
          {reading ? '读取中…' : '导入外部模板'}
          <input
            type="file"
            aria-label="导入外部模板"
            accept=".potx,.pptx,.thmx"
            disabled={reading}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void read(f)
              e.target.value = ''
            }}
          />
        </label>
        <p className="note">支持 POTX、PPTX 和 THMX。提取配色、字体和部分装饰，保留当前内容与 16∶9 版式。</p>
        {theme?.partial && <p className="warn">部分装饰无法还原，请检查预览。</p>}
      </section>
    </div>
  )
}
