import pptxgen from 'pptxgenjs'
import JSZip from 'jszip'
import type { Kind, Slide, Style, Theme } from './types'

const WIDTH = 40 / 3
const HEIGHT = 7.5
const EDGE = 0.88
const SPAN = WIDTH - 2 * EDGE
const FACE = 'Microsoft YaHei'
const MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const LAYOUTS = ['封面', '正文']
const section: Record<Kind, string> = {
  lead: '开场',
  claim: '要点',
  data: '数据',
  steps: '步骤',
  decision: '结论',
}
const twoDigits = (n: number) => String(n).padStart(2, '0')
const safeFont = (s?: string) => (s && /^[\p{L}\p{M}\p{N} _.-]{1,60}$/u.test(s) ? s : FACE)
const clean = (s: string) =>
  s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu, '')

function defaultStyle(dark: boolean): Style {
  return dark
    ? { bg: '142B59', fg: 'FFFFFF', sub: 'DFEAFF', accent: 'DFEAFF', track: '395481', decor: [] }
    : { bg: 'FFFFFF', fg: '102043', sub: '394E6F', accent: '254FFF', track: 'DFE8FA', decor: [] }
}

// PowerPoint and WPS can wrap CJK and Latin text differently. Reserve space
// for punctuation, hard breaks and fallback fonts before native shrink-to-fit.
function fit(copy: string, w: number, h: number, preferred: number) {
  const lines = copy.split('\n').map((line) =>
    Array.from(line).reduce((sum, ch) => {
      if (/\s/.test(ch)) return sum + 0.38
      if (/[a-z0-9]/.test(ch)) return sum + 0.65
      if (/[A-Z]/.test(ch)) return sum + 0.81
      return sum + 1
    }, 0),
  )
  for (let pt = preferred; pt > 11; pt--) {
    const columns = Math.max(1, Math.floor((w * 72 * 0.94) / pt))
    const rows = lines.reduce((n, count) => n + Math.max(1, Math.ceil(count / columns)), 0)
    if (rows * pt * 1.42 <= h * 72) return pt
  }
  return 11
}

function percent(value: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*[%％]$/.exec(value.trim())
  if (!match || Number(match[1]) > 100) return undefined
  return Number(match[1]) / 100
}

// Only use the imported style model. Do not insert files, hyperlinks, text,
// animations, or arbitrary XML from a user's original document.
function setLayouts(deck: pptxgen, theme: Theme) {
  LAYOUTS.forEach((title, i) => {
    const { bg, decor } = theme.pages[i]
    const objects = decor.map(({ x, y, w, h, kind, color, src }, j) => {
      const pos = { x: x * WIDTH, y: y * HEIGHT, w: w * WIDTH, h: h * HEIGHT, objectName: '装饰 ' + (j + 1) }
      if (kind === 'image') {
        if (!src || !/^data:image\/(?:png|jpeg);base64,/i.test(src)) throw new Error('模板图片格式无效')
        return { image: { ...pos, data: src } }
      }
      // The master API creates rectangles. Restore the selected geometry later.
      return { rect: { ...pos, fill: { color: color || bg }, line: { transparency: 100 } } }
    })
    deck.defineSlideMaster({ title, background: { color: bg }, objects })
  })
}

// Patch only the fixed, freshly produced PptxGenJS theme and layouts. All
// replacement values are allow-listed fonts, six-digit colours or constants.
// This keeps imported colours editable in Office's Design pane, too.
async function restoreTheme(bytes: ArrayBuffer, theme: Theme): Promise<Blob> {
  const zip = await JSZip.loadAsync(bytes)
  const themePart = zip.file('ppt/theme/theme1.xml')
  if (!themePart) throw new Error('没有找到导出主题，请重试。')
  const xml = (await themePart.async('string'))
    .replace(/<a:(dk[12]|lt[12]|accent[1-6]|hlink|folHlink)>[\s\S]*?<\/a:\1>/g, (old, key: string) => {
      const rgb = theme.scheme[key]
      return /^[\da-f]{6}$/i.test(rgb) ? '<a:' + key + '><a:srgbClr val="' + rgb + '"/></a:' + key + '>' : old
    })
    .replace(/<a:(majorFont|minorFont)>[\s\S]*?<\/a:\1>/g, (old: string, role: string) => {
      const name = safeFont(role === 'majorFont' ? theme.head : theme.body)
      return old.replace(
        /(<a:(?:ea|font script="Hans") typeface=")[^"]*"/g,
        (_, start: string) => start + name + '"',
      )
    })
  zip.file(themePart.name, xml)
  for (const file of zip.file(/^ppt\/slideLayouts\/slideLayout\d+\.xml$/)) {
    const original = await file.async('string')
    const index = LAYOUTS.findIndex((name) => original.includes('<p:cSld name="' + name + '"'))
    if (index === -1) continue
    const shapes = theme.pages[index].decor.filter((item) => item.kind !== 'image')
    let n = 0
    const type = index === 0 ? 'title' : 'obj'
    const layout = original
      .replace(
        /<p:sldLayout\b[^>]*>/,
        (root) => root.replace(/\s+type="[^"]*"/, '').slice(0, -1) + ' type="' + type + '">',
      )
      .replace(/<p:sp>[\s\S]*?<\/p:sp>/g, (sp: string) => {
        const kind = shapes[n++]?.kind
        return kind === 'ellipse' || kind === 'roundRect'
          ? sp.replace('<a:prstGeom prst="rect"', '<a:prstGeom prst="' + kind + '"')
          : sp
      })
    zip.file(file.name, layout)
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: MIME })
}

function renderPage(deck: pptxgen, page: Slide, index: number, count: number, theme: Theme | null) {
  const layoutIndex = index === 0 ? 0 : 1
  const dark = page.kind === 'lead' || page.kind === 'decision'
  const { bg, fg, accent, sub, track } = theme?.pages[layoutIndex] ?? defaultStyle(dark)
  const slide = theme ? deck.addSlide({ masterName: LAYOUTS[layoutIndex] }) : deck.addSlide()
  if (!theme) slide.background = { color: bg }

  function text(
    name: string,
    value: string,
    x: number,
    y: number,
    w: number,
    h: number,
    points: number,
    color: string,
    bold = false,
    valign: 'middle' | 'top' | 'bottom' = 'middle',
  ) {
    const content = clean(value)
    if (!content.trim()) return
    slide.addText(content, {
      objectName: name,
      x,
      y,
      w,
      h,
      margin: 0,
      lang: 'zh-CN',
      fontFace: safeFont(name === '标题' ? theme?.head : theme?.body),
      fontSize: fit(content, w, h, points),
      color,
      bold,
      align: 'left',
      valign,
      paraSpaceBefore: 0,
      paraSpaceAfter: 0,
      fit: 'shrink',
      wrap: true,
    })
  }
  function bar(name: string, x: number, y: number, w: number, h: number, color: string, round = false) {
    if (!(w > 0)) return
    slide.addShape(round ? deck.ShapeType.roundRect : deck.ShapeType.rect, {
      objectName: name,
      x,
      y,
      w,
      h,
      fill: { color },
      line: { transparency: 100 },
      rectRadius: round ? h / 2 : 0,
    })
  }

  bar('页眉标记', EDGE, 0.68, 0.35, 0.055, dark && !theme ? '7FA8FF' : accent)
  text(
    '页码',
    twoDigits(index + 1) + ' / ' + twoDigits(count),
    EDGE + 0.56,
    0.46,
    1.17,
    0.49,
    15,
    accent,
    true,
  )
  text('章节', section[page.kind], EDGE + 1.82, 0.46, SPAN - 1.82, 0.49, 15, accent, true)

  const rows =
    page.kind === 'steps'
      ? clean(page.body)
          .split('\n')
          .map((t) => t.trim())
          .filter(Boolean)
      : []
  if (page.kind === 'data' && page.metrics.length) {
    const metrics = page.metrics
    const gap = metrics.length === 2 ? 1.56 : 0.32
    const width = (SPAN - gap * (metrics.length - 1)) / metrics.length
    const rates = metrics.map((item) => percent(item.value))
    const hasBars = rates.every((rate) => rate !== undefined)
    const pt = Math.min(...metrics.map((m) => fit(m.value, width, 1.54, 74)))
    text('标题', page.title, EDGE, 1.08, SPAN, 1.4, 36, fg, true)
    metrics.forEach(({ label, value, detail }, i) => {
      const x = EDGE + i * (width + gap)
      const color = i === metrics.length - 1 ? accent : fg
      const name = '指标 ' + (i + 1)
      text(name, value, x, 2.53, width, 1.54, pt, color, true)
      text(
        name + ' 说明',
        [label, detail].filter(Boolean).join(' · '),
        x,
        4.1,
        width,
        hasBars ? 0.76 : 1.03,
        18,
        sub,
      )
      if (hasBars) {
        bar(name + ' 刻度', x, 5.12, width, 0.14, track, true)
        bar(name + ' 占比', x, 5.12, width * rates[i], 0.14, color, true)
      }
    })
    if (metrics.length === 2) {
      slide.addShape(deck.ShapeType.line, {
        objectName: '指标比较',
        x: (WIDTH - 0.58) / 2,
        y: 3.35,
        w: 0.58,
        h: 0,
        line: { color: accent, width: 3, endArrowType: 'arrow' },
      })
    }
    if (page.body.trim()) bar('页脚分隔', EDGE, 5.73, SPAN, 0.014, track)
    text('正文', page.body, EDGE, 5.84, SPAN, 1.22, 19, sub)
  } else if (rows.length && rows.length <= 6) {
    text('标题', page.title, EDGE, 1.08, SPAN, 1.4, 36, fg, true)
    const height = 4.24 / rows.length
    rows.forEach((line, i) => {
      const y = 2.63 + i * height
      if (i > 0) bar('步骤分隔 ' + i, EDGE, y, SPAN, 0.012, track)
      text('步骤号 ' + (i + 1), twoDigits(i + 1), EDGE, y + 0.04, 0.79, height - 0.08, 23, accent, true)
      text('步骤 ' + (i + 1), line, EDGE + 0.99, y + 0.04, SPAN - 0.99, height - 0.08, 24, sub)
    })
  } else {
    text('标题', page.title, EDGE, 1.23, SPAN, 2.36, dark ? 46 : 41, fg, true, 'bottom')
    text('正文', page.body, EDGE, 3.99, SPAN, 2.7, dark ? 23 : 25, sub, false, 'top')
  }
  slide.addNotes(clean([page.core, page.extra].filter(Boolean).join('\n\n')))
}

/** Snapshot all editable text and speaker notes before the first async write. */
export async function exportPptx(title: string, slides: Slide[], theme: Theme | null): Promise<Blob> {
  if (!slides.length) throw new Error('请先生成至少一页幻灯片。')
  if (theme && (!theme.pages[0] || !theme.pages[1])) throw new Error('请重新选择完整的模板。')
  const deck = new pptxgen()
  deck.layout = 'LAYOUT_WIDE'
  deck.title = clean(title).trim() || '准点汇报'
  deck.author = deck.company = 'MinuteDeck'
  deck.theme = { headFontFace: safeFont(theme?.head), bodyFontFace: safeFont(theme?.body) }
  if (theme) setLayouts(deck, theme)
  slides.forEach((page, i) => renderPage(deck, page, i, slides.length, theme))
  const bytes = await deck.write({ outputType: 'arraybuffer', compression: !theme })
  if (!(bytes instanceof ArrayBuffer)) throw new Error('生成 PPTX 失败，请重新导出。')
  return theme ? restoreTheme(bytes, theme) : new Blob([bytes], { type: MIME })
}
