import JSZip from 'jszip'

// Extract a small, non-executable style model. Never copy a source package,
// external relationships, text boxes or speaker notes into a new presentation.
const pick = (el, tag) => el?.getElementsByTagNameNS('*', tag)[0]
const kids = (el, tag) => [...(el?.children || [])].filter((c) => !tag || c.localName === tag)
const child = (el, tag) => kids(el, tag)[0]
const attr = (el, k) => el?.getAttribute(k) || ''
const findRel = (el, k) =>
  [...(el?.attributes || [])].find((a) => a.localName === k && a.namespaceURI?.endsWith('/relationships'))
    ?.value
const rgb = (c) => (c && /^[0-9a-fA-F]{6}$/.test(c) ? c.toUpperCase() : null)
const direct = (n) => rgb(attr(n, 'lastClr')) || rgb(attr(n, 'val'))
const triple = (s) => s.match(/../g).map((h) => parseInt(h, 16))
const blend = (a, b, t) =>
  triple(a)
    .map((v, i) =>
      Math.round(v * (1 - t) + triple(b)[i] * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()
function light(s) {
  const [r, g, b] = triple(s)
    .map((x) => x / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)
function inks(bg, scheme) {
  const colors = [scheme.dk1, scheme.lt1, scheme.dk2, scheme.lt2, '111827', 'FFFFFF', '000000'].filter(
    Boolean,
  )
  const fg =
    colors.find((c) => contrast(bg, c) >= 5.5) || colors.sort((a, b) => contrast(bg, b) - contrast(bg, a))[0]
  let accent = scheme.accent1
  for (let i = 0; i < 7 && contrast(bg, accent) < 3.1; i++) accent = blend(accent, fg, 0.18)
  return { fg, accent, sub: blend(fg, bg, 0.15), track: blend(bg, fg, 0.15) }
}
function font(node) {
  const hans = kids(node, 'font').find((z) => attr(z, 'script') === 'Hans')
  const list = [child(node, 'ea'), hans, child(node, 'latin')].map((x) => attr(x, 'typeface').trim())
  return list.find((s) => /^[\p{L}\p{M}\p{N} _.-]{1,60}$/u.test(s)) || 'Microsoft YaHei'
}
const error = (m) => {
  throw new Error(m)
}
const bad = '文件内容无法识别。请用 PowerPoint 或 WPS 另存为未加密的 .pptx 再试。'
const huge = '模板内容过大。请只保留需要的母版，压缩图片后再试。'
export async function loadTemplate(file) {
  if (!/\.(?:thmx|pptx|potx)$/i.test(file.name)) {
    error(
      /\.(dpt|dps)$/i.test(file.name)
        ? '请在 WPS 中打开此文件，另存为 .pptx 再导入。'
        : '请选择 .potx、.pptx 或 .thmx 文件。',
    )
  }
  if (!file.size) error(bad)
  if (file.size > 25 * 1024 ** 2) error('文件超过 25 MB，请先精简后再导入。')
  const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => error(bad))
  const names = Object.keys(zip.files)
  if (names.length > 3500) error(huge)
  if (names.some((f) => /vbaProject\.bin$/i.test(f)))
    error('暂不支持含宏文件，请另存为无宏的 .potx 或 .pptx。')
  if (!zip.file('[Content_Types].xml')) error(bad)
  const cache = new Map(),
    pictures = new Map(),
    xmlCache = new Map()
  let readBytes = 0
  // Only decompress selected local parts. Bound both declared and observed lengths.
  function bytes(path, cap) {
    if (cache.has(path)) return cache.get(path)
    const part = zip.file(path)
    if (!part) return null
    if (part._data.uncompressedSize > cap) error(huge)
    const result = new Promise((resolve, reject) => {
      const chunks = []
      let total = 0
      const stream = part.internalStream('uint8array')
      stream
        .on('data', (c) => {
          total += c.length
          readBytes += c.length
          if (total > cap || readBytes > 22 * 1024 ** 2) {
            stream.pause()
            reject(new Error(huge))
            return
          }
          chunks.push(c)
        })
        .on('error', () => reject(new Error(bad)))
        .on('end', () => {
          const out = new Uint8Array(total)
          let off = 0
          for (const c of chunks) {
            out.set(c, off)
            off += c.length
          }
          resolve(out)
        })
        .resume()
    })
    cache.set(path, result)
    return result
  }
  async function xml(path) {
    if (!path) return null
    if (xmlCache.has(path)) return xmlCache.get(path)
    const data = await bytes(path, 3 * 1024 ** 2)
    if (!data) return null
    const source = new TextDecoder().decode(data)
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) error(bad)
    const root = new DOMParser().parseFromString(source, 'application/xml').documentElement
    if (root.localName === 'parsererror' || pick(root, 'parsererror')) error(bad)
    xmlCache.set(path, root)
    return root
  }
  async function links(path) {
    if (!path) return []
    const slash = path.lastIndexOf('/') + 1,
      dir = path.slice(0, slash)
    const rels = await xml(dir + '_rels/' + path.slice(slash) + '.rels')
    const out = []
    for (const n of kids(rels, 'Relationship')) {
      const target = attr(n, 'Target')
      if (
        !target ||
        /external/i.test(attr(n, 'TargetMode')) ||
        /[:\\?#]/.test(target) ||
        target.startsWith('//')
      )
        continue
      const parts = target.startsWith('/') ? [] : dir.split('/').filter(Boolean)
      for (const bit of target.split('/')) {
        if (bit === '..') parts.pop()
        else if (bit && bit !== '.') parts.push(bit)
      }
      const f = parts.join('/')
      if (zip.file(f)) out.push({ id: attr(n, 'Id'), type: attr(n, 'Type').split('/').pop(), path: f })
    }
    return out
  }
  const presPath = ['ppt/presentation.xml', 'theme/presentation.xml'].find((f) => zip.file(f))
  const pres = await xml(presPath)
  if ((!pres && !/\.thmx$/i.test(file.name)) || (pres && pres.localName !== 'presentation')) error(bad)
  const presLinks = await links(presPath)
  function resolve(ls, node, kind) {
    const options = ls.filter((l) => l.type === kind)
    return (options.find((l) => l.id === findRel(node, 'id')) || options[0])?.path
  }
  const masterPath =
    resolve(presLinks, pick(pres, 'sldMasterId'), 'slideMaster') ||
    names.find((n) => /\/slideMasters\/slideMaster\d+\.xml$/i.test(n))
  const master = await xml(masterPath),
    masterLinks = await links(masterPath)
  const themePath =
    resolve(masterLinks, null, 'theme') ||
    resolve(presLinks, null, 'theme') ||
    names.find((n) => /(^|\/)theme\d*\.xml$/i.test(n))
  const theme = await xml(themePath),
    clr = pick(theme, 'clrScheme')
  const scheme = {}
  for (const id of [
    'dk1',
    'lt1',
    'dk2',
    'lt2',
    'accent1',
    'accent2',
    'accent3',
    'accent4',
    'accent5',
    'accent6',
    'hlink',
    'folHlink',
  ]) {
    const c = direct(child(clr, id)?.firstElementChild)
    if (c) scheme[id] = c
  }
  if (!scheme.accent1 || !scheme.dk1 || !scheme.lt1)
    error('没有找到可用的主题色。请将原文件另存为带设计主题的 .pptx。')
  const head = font(pick(theme, 'majorFont')),
    body = font(pick(theme, 'minorFont'))
  const size = pick(pres, 'sldSz'),
    W = +attr(size, 'cx') || 12192000,
    H = +attr(size, 'cy') || 6858000
  if (!Number.isFinite(W) || !Number.isFinite(H) || W < 1 || H < 1) error(bad)
  const map = pick(master, 'clrMap')
  const alias = { bg1: 'lt1', bg2: 'lt2', tx1: 'dk1', tx2: 'dk2' }
  const sColor = (n) => {
    if (!n) return null
    const node = kids(n).find((c) => ['srgbClr', 'sysClr', 'schemeClr'].includes(c.localName))
    const key = attr(node, 'val')
    let color = node?.localName === 'schemeClr' ? scheme[attr(map, key) || alias[key] || key] : direct(node)
    if (!rgb(color)) return null
    for (const op of kids(node)) {
      const t = Math.min(1, Math.max(0, Number(attr(op, 'val')) / 100000))
      if (!Number.isFinite(t)) continue
      if (op.localName === 'tint') color = blend(color, 'FFFFFF', 1 - t)
      if (op.localName === 'shade' || op.localName === 'lumMod') color = blend(color, '000000', 1 - t)
      if (op.localName === 'lumOff') color = blend(color, 'FFFFFF', t)
    }
    return color
  }
  let partial = false
  async function picture(container, rels) {
    const embed = findRel(pick(container, 'blip'), 'embed')
    const path = embed && rels.find((l) => l.id === embed && l.type === 'image')?.path
    if (!path || !/\.(png|jpe?g)$/i.test(path)) return null
    if (pictures.has(path)) return pictures.get(path)
    if (pictures.size >= 8 || zip.file(path)._data.uncompressedSize > 3500000) return null
    const img = await bytes(path, 3500000)
    const type =
      img[0] === 137 && img[1] === 80 && img[2] === 78 && img[3] === 71
        ? 'image/png'
        : img[0] === 255 && img[1] === 216 && img[2] === 255
          ? 'image/jpeg'
          : null
    if (!type) return null
    const blob = new Blob([img], { type })
    try {
      const probe = new Image()
      const ref = URL.createObjectURL(blob)
      try {
        probe.src = ref
        await probe.decode()
        if (!probe.naturalWidth || probe.naturalWidth * probe.naturalHeight > 18000000) return null
      } finally {
        URL.revokeObjectURL(ref)
      }
      const data = await new Promise((ok, fail) => {
        const r = new FileReader()
        r.onload = () => ok(r.result)
        r.onerror = fail
        r.readAsDataURL(blob)
      })
      pictures.set(path, data)
      return data
    } catch {
      return null
    }
  }
  async function layer(root, rels, backgroundOnly = false) {
    const bg = pick(root, 'bg'),
      bgPr = child(bg, 'bgPr')
    const color = sColor(child(bgPr, 'solidFill')) || sColor(child(bg, 'bgRef'))
    const fill = child(bgPr, 'blipFill')
    const image = fill && (await picture(fill, rels))
    if (bg && !color && !image) partial = true
    const decor = []
    if (!backgroundOnly)
      for (const sp of kids(pick(root, 'spTree'))) {
        if (
          ['nvGrpSpPr', 'grpSpPr'].includes(sp.localName) ||
          pick(sp, 'ph') ||
          attr(pick(sp, 'cNvPr'), 'hidden') === '1'
        )
          continue
        if (decor.length >= 36) {
          partial = true
          break
        }
        if (!['pic', 'sp'].includes(sp.localName) || pick(sp, 'txBody')?.textContent.trim()) {
          partial = true
          continue
        }
        const pr = child(sp, 'spPr'),
          xf = child(pr, 'xfrm'),
          off = child(xf, 'off'),
          ext = child(xf, 'ext')
        const x = +attr(off, 'x') / W,
          y = +attr(off, 'y') / H,
          w = +attr(ext, 'cx') / W,
          h = +attr(ext, 'cy') / H
        if (!(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= 1.0001 && y + h <= 1.0001) || +attr(xf, 'rot')) {
          partial = true
          continue
        }
        if (sp.localName === 'pic') {
          const src = await picture(sp, rels)
          if (src) decor.push({ x, y, w, h, kind: 'image', src })
          else partial = true
        } else {
          const kind = attr(child(pr, 'prstGeom'), 'prst')
          const c = sColor(child(pr, 'solidFill'))
          if (c && ['rect', 'ellipse', 'roundRect'].includes(kind)) decor.push({ x, y, w, h, kind, color: c })
          else partial = true
        }
      }
    return { color, image, decor, hide: /^(0|false)$/.test(attr(root, 'showMasterSp')) }
  }
  const base = await layer(master, masterLinks)
  const layouts = []
  for (const l of masterLinks.filter((l) => l.type === 'slideLayout').slice(0, 18)) {
    const root = await xml(l.path)
    layouts.push({ root, path: l.path, type: attr(root, 'type') })
    if (layouts.some((x) => x.type === 'title') && layouts.some((x) => x.type === 'obj')) break
  }
  const title = layouts.find((l) => l.type === 'title') || layouts[0]
  const bodyLayout =
    ['obj', 'tx', 'titleOnly', 'blank'].map((key) => layouts.find((l) => l.type === key)).find(Boolean) ||
    layouts[1] ||
    title
  const pages = []
  const slideIds = kids(pick(pres, 'sldIdLst'), 'sldId')
  for (const [i, layout] of [title, bodyLayout].entries()) {
    const layoutLayer = await layer(layout?.root, await links(layout?.path))
    const layers = [base, layoutLayer]
    if (slideIds[i]) {
      const sp = resolve(presLinks, slideIds[i], 'slide')
      layers.push(await layer(await xml(sp), await links(sp), true))
    }
    const painted = layers.filter((l) => l.color || l.image).pop()
    const bg = painted?.color || base.color || scheme.lt1
    const decor = []
    if (painted?.image) decor.push({ kind: 'image', src: painted.image, x: 0, y: 0, w: 1, h: 1 })
    if (!layers[2]?.hide) {
      if (!layoutLayer.hide) decor.push(...base.decor)
      decor.push(...layoutLayer.decor)
    }
    pages.push({ bg, decor, ...inks(bg, scheme) })
  }
  return {
    name: file.name.slice(0, 120),
    label: (attr(theme, 'name') || attr(clr, 'name') || '自定义').slice(0, 60),
    scheme,
    head,
    body,
    pages,
    partial,
    scaled: Math.abs(W / H - 16 / 9) > 0.015,
  }
}
