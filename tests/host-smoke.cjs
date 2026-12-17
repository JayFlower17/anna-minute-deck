// Run npm run build:anna first, then node tests/host-smoke.cjs <path-to-playwright-core>.
// Test-only host. All page requests are fulfilled locally or blocked.
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { chromium } = require(process.argv[2] || 'playwright-core')

function fixture() {
  parent.calls = []
  parent.catalog = []
  parent.db = {}
  parent.conflicts = []
  parent.sessions = []
  parent.voiceFailure = false
  parent.audioErrors = []
  parent.transcripts = ['今天先对齐试点的范围。', '第二步，核对活动流程。']
  const audio = {
    async session(config) {
      if (parent.sessions.some((s) => !s.ended)) parent.audioErrors.push('overlapping sessions')
      const index = parent.sessions.length
      const reserved = parent.db['minute-deck-ledger-v1']?.value.voiceSeconds
      const row = { config, reserved, frames: 0, samples: 0, flushes: 0, ended: false }
      parent.sessions.push(row)
      if (parent.voiceFailure) {
        row.ended = true
        throw Object.assign(Error('not_supported'), { code: 'not_supported' })
      }
      const listeners = new Map()
      function emit(name, detail) {
        for (const fn of listeners.get(name) || []) fn(detail)
      }
      const text = parent.transcripts[index] || '在本机保留余下录音。'
      let usage
      return {
        get ended() {
          return row.ended
        },
        get usage() {
          return usage
        },
        on(name, fn) {
          if (!listeners.has(name)) listeners.set(name, new Set())
          listeners.get(name).add(fn)
          return () => listeners.get(name).delete(fn)
        },
        sendAudio(samples) {
          if (row.ended) parent.audioErrors.push('audio after end')
          if (Object.prototype.toString.call(samples) !== '[object Int16Array]' || !samples.length)
            parent.audioErrors.push('expected PCM16')
          row.samples += samples.length
          row.frames++
          if (row.frames === 1) emit('asr_partial', { text: text.slice(0, 5) })
          if (row.frames === 2) emit('asr_partial', { text: text.slice(0, -1) })
          return samples.byteLength
        },
        flushAudio() {
          row.flushes++
          setTimeout(() => {
            if (row.flushes === 1) emit('asr_final', { text })
            emit('asr_paused', { reason: 'flushed' })
          }, 60)
        },
        async end() {
          if (row.ended) parent.audioErrors.push('duplicate end')
          row.ended = true
          usage = { total_asr_seconds: row.samples / 16000, total_tts_characters: 0 }
          emit('ended', usage)
          // A late packet from the previous page must not be attributed to the next.
          setTimeout(() => emit('asr_final', { text: '迟到的上一页文字。' }), 50)
          return usage
        },
      }
    },
  }
  const storage = {
    async get({ key }) {
      return structuredClone(parent.db[key] || { exists: false, value: null })
    },
    async set({ key, value, if_match }) {
      const row = parent.db[key]
      if (row?.etag !== if_match) {
        parent.conflicts.push(key)
        throw Error('precondition_failed')
      }
      const etag = String(1 + Number(row?.etag || 0))
      parent.db[key] = { value: structuredClone(value), etag, exists: true }
      return { etag }
    },
  }
  const model = 'fixture-only'
  const llm = {
    async catalog(args) {
      parent.catalog.push(args.serviceType)
      if (args.serviceType === 'stt')
        return {
          models: [{ modelName: 'fixture-asr', isUserPreferred: true, pricing: {} }],
          quota: { remainingCU: 10 },
        }
      return {
        models: [
          {
            modelName: model,
            isUserPreferred: true,
            pricing: { unit: 'per_million_tokens', inputCU: 10, outputCU: 25, costMultiplier: 1 },
            capabilities: { contextLength: 64000, maxOutputTokens: 8192 },
          },
        ],
        quota: { remainingCU: 10 },
      }
    },
    async complete(request) {
      const prompt = JSON.parse(request.messages[0].content.text)
      const ledger = parent.db['minute-deck-ledger-v1']?.value
      parent.calls.push({ prompt, reserved: ledger?.pending, cap: request.maxTokens })
      if (parent.fail && prompt.outline) throw Error('Simulated timeout after dispatch')
      const data = prompt.outline
        ? {
            slides: prompt.outline.map((row) => ({
              id: row.id,
              body: row.point,
              core: '先讲清' + row.title,
              extra: '',
              key: '重点',
              check: '说明白了吗？',
              metrics: [],
            })),
          }
        : {
            outline: ['为什么做', '如何验证', '接下来做什么'].map((title, i) => ({
              title,
              point: ['先对齐范围', '核对活动流程', '明确下一步'][i],
              kind: ['lead', 'claim', 'decision'][i],
              weight: 3,
              source: [1],
              sec: [40, 78, 40][i],
            })),
          }
      return {
        role: 'assistant',
        model,
        content: { type: 'text', text: JSON.stringify(data) },
        stopReason: 'endTurn',
        usage: { inputTokens: 120, outputTokens: 180, totalTokens: 300 },
        _meta: { quotaConsumed: 0.025 },
      }
    },
  }
  const rpc = (methods) =>
    new Proxy(methods, {
      get(target, key) {
        if (key === 'then') throw Error('A host namespace must not be awaited')
        return target[key]
      },
    })
  parent.host = { llm: rpc(llm), storage: rpc(storage), audio: rpc(audio) }
}

async function voiceSmoke(page, frame) {
  const target = path.resolve(__dirname, '../test-results')
  fs.mkdirSync(target, { recursive: true })
  const dialog = frame.locator('dialog.tr-dialog')
  const button = (name) => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const click = (name) => button(name).click()
  const sessions = () => page.evaluate(() => window.sessions)
  const charged = () => page.evaluate(() => window.db['minute-deck-ledger-v1'].value.voiceSeconds)
  const tracks = () => frame.locator('body').evaluate(() => window.micTracks.map((track) => track.readyState))
  const snapshot = async (name, mobile = false) => {
    const host = page.locator('iframe')
    await host.evaluate((el, narrow) => {
      el.width = narrow ? 360 : 1320
      el.height = narrow ? 740 : 850
    }, mobile)
    await host.screenshot({ path: path.join(target, '11-' + name + '.png') })
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'horizontal overflow at ' + name,
    )
  }

  await click('全稿试讲')
  await snapshot('modes')
  await click(/实时转写/)
  await button('开始实时转写').waitFor()
  await snapshot('consent-m', true)
  await snapshot('consent')
  assert.deepEqual(await sessions(), [])
  assert.deepEqual(await tracks(), [])
  await click('开始实时转写')
  const expected = await page.evaluate(() => window.transcripts)
  await dialog.getByText(expected[0].slice(0, -1)).waitFor()
  assert.deepEqual(await tracks(), ['live'])
  await snapshot('live-m', true)
  await snapshot('live')
  await click('暂停')
  await button('继续').waitFor()
  const paused = (await sessions())[0].frames
  // Stay paused beyond a full capture block, to detect unintended streaming.
  await page.waitForTimeout(520)
  assert.equal((await sessions())[0].frames, paused)
  await click('继续')
  await page.waitForFunction((n) => window.sessions[0].frames > n, paused)
  await click('下一页')
  await dialog.getByText(expected[1].slice(0, -1)).waitFor()
  assert.ok(!(await dialog.innerText()).includes(expected[0]))
  await click('结束试讲')
  await button('返回编辑').waitFor()
  assert.deepEqual(await tracks(), ['ended'])
  const rows = await sessions()
  assert.equal(rows.length, 2)
  for (const row of rows) {
    assert.equal(row.config.llm, 'none')
    assert.equal(row.config.language, 'zh')
    assert.ok(row.config.maxDurationSec > 0)
    assert.ok(row.frames >= 2 && row.samples > 0)
    assert.ok(row.reserved >= row.samples / 16000)
    assert.ok(row.ended && row.flushes > 0)
  }
  assert.equal(await charged(), Math.ceil((rows[0].samples + rows[1].samples) / 16000))
  for (let i = 0; i < expected.length; i++) {
    await dialog.locator('.tr-list button').nth(i).click()
    await click(/深度优化/)
    const field = dialog.locator('textarea')
    assert.equal(await field.inputValue(), expected[i])
    if (i === 0) {
      await snapshot('transcript')
      await field.fill('已核对原话，等待本人确认。')
    }
    await click('返回记录')
    await click('全稿记录')
  }
  await click('返回编辑')
  assert.equal(await page.evaluate(() => window.calls.length), 2)
  assert.doesNotMatch(
    await page.evaluate(() => JSON.stringify(window.db)),
    /今天先对齐试点|第二步，核对|已核对原话，等待/,
  )
  assert.deepEqual(await page.evaluate(() => window.audioErrors), [])

  // Stop transmitting during practice; the local recording and clock must keep running.
  await click('试讲本页')
  await click(/实时转写/)
  await click('开始实时转写')
  await page.waitForFunction(() => window.sessions[2]?.frames >= 2)
  await click('停止转写')
  await page.waitForFunction(() => window.sessions[2].ended)
  assert.deepEqual(await tracks(), ['ended', 'live'])
  await click('完成试讲')
  await dialog.locator('audio').waitFor()
  assert.deepEqual(await tracks(), ['ended', 'ended'])
  await click('返回编辑')
  const beforeFailure = await charged()

  await page.evaluate(() => {
    window.voiceFailure = true
  })
  await click('试讲本页')
  await click(/实时转写/)
  await click('开始实时转写')
  await page.waitForFunction(() => window.sessions.length === 4)
  await dialog.locator('.tr-error').waitFor()
  await snapshot('unavailable')
  assert.deepEqual(await tracks(), ['ended', 'ended', 'ended'])
  assert.equal(await charged(), beforeFailure)
  await click(/仅计时/)
  await click('完成试讲')
  await click('返回编辑')
  assert.equal((await sessions()).length, 4)
  assert.deepEqual(await tracks(), ['ended', 'ended', 'ended'])
  assert.deepEqual(await page.evaluate(() => window.audioErrors), [])
  assert.equal(await page.evaluate(() => window.calls.length), 2)
  assert.deepEqual(await page.evaluate(() => window.conflicts), [])
  console.log('PASS live transcription, pause, per-page confirmation, mic cleanup and fallback')
}

async function main() {
  const bundle = path.resolve(__dirname, '../bundle')
  const base = 'https://minute-deck.invalid'
  const sdk = '/static/anna-apps/_sdk/latest/index.js'
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND',
    ],
  })
  const errors = []
  try {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 1366, height: 900 },
    })
    await context.addInitScript(() => {
      const media = navigator.mediaDevices
      if (!media || window === window.parent) return
      window.micTracks = []
      const get = media.getUserMedia.bind(media)
      media.getUserMedia = async (opts) => {
        const stream = await get(opts)
        window.micTracks.push(...stream.getAudioTracks())
        return stream
      }
    })
    for (const fail of [false, true]) {
      const page = await context.newPage()
      page.setDefaultTimeout(5500)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url())
        const p = url.pathname
        if (url.origin === base && route.request().method() === 'GET') {
          if (p === '/')
            return route.fulfill({
              contentType: 'text/html',
              body:
                '<meta charset="utf-8"><script>(' +
                fixture.toString() +
                ')();window.fail=' +
                fail +
                '</script>' +
                '<iframe src="/index.html" width="1320" height="850"></iframe>',
            })
          if (p === sdk)
            return route.fulfill({
              contentType: 'text/javascript',
              body: 'export const AnnaAppRuntime = {connect:async()=>parent.host};',
            })
          if (p === '/index.html' || /^\/assets\/[\w.-]+\.(css|js|png)$/.test(p)) {
            const file = path.join(bundle, p.slice(1))
            if (fs.existsSync(file)) return route.fulfill({ path: file })
          }
        }
        errors.push('Denied: ' + url)
        return route.abort()
      })
      await page.goto(base)
      const frame = page.frameLocator('iframe')
      const button = (name) => frame.getByRole('button', { name, exact: true })
      const snapshot = () =>
        page.evaluate(() => ({
          calls: window.calls,
          catalog: window.catalog,
          conflicts: window.conflicts,
          ledger: window.db['minute-deck-ledger-v1']?.value,
        }))
      const waitForSave = (phase) =>
        page.waitForFunction((p) => {
          const data = window.db['minute-deck-draft-v1']?.value
          return !!data && JSON.parse(data).project.phase === p
        }, phase)
      const reload = async () => {
        const navigated = page.waitForEvent('framenavigated', { predicate: (f) => !!f.parentFrame() })
        await page.evaluate(() => document.querySelector('iframe').contentWindow.location.reload())
        await navigated
      }
      await frame.getByLabel('汇报主题').fill('三页试讲')
      await frame.locator('#source').fill('本轮只核对活动流程。')
      await frame.getByLabel('幻灯片页数').selectOption('3')
      await button('生成大纲').evaluate((b) => {
        b.click()
        b.click()
      })
      await frame
        .getByLabel('第2页标题')
        .fill('确认后的标题')
        .catch(async (e) => {
          console.error(errors, await snapshot(), await frame.locator('body').innerText())
          throw e
        })
      await button('确认大纲，选模板').click()
      await button('生成 PPT').waitFor()
      const first = await snapshot()
      assert.equal(first.calls.length, 1)
      assert.equal(first.calls[0].prompt.pages, 3)
      assert.equal(first.calls[0].prompt.outline, undefined)
      assert.equal(first.ledger.used, 300)
      assert.equal(first.ledger.pending, false)
      await waitForSave(2)
      await button('生成 PPT').click()
      if (fail) {
        await frame.getByText(/费用尚未核实/).waitFor()
        await reload()
        await button('生成 PPT').click()
        await frame.getByText(/费用尚未核实/).waitFor()
      } else {
        await button('导出 PPTX').waitFor()
        await waitForSave(3)
        await reload()
        await button('导出 PPTX').waitFor()
        const slides = await page.evaluate(
          () => JSON.parse(window.db['minute-deck-draft-v1'].value).project.slides,
        )
        assert.equal(slides.length, 3)
        assert.equal(slides[1].title, '确认后的标题')
        assert.equal(slides[1].core, '先讲清确认后的标题')
      }
      const after = await snapshot()
      assert.deepEqual(after.conflicts, [])
      assert.deepEqual(after.catalog, ['text', 'text'])
      assert.equal(after.calls.length, 2)
      assert.ok(after.calls.every((c) => c.reserved && c.cap > 0))
      assert.equal(after.calls[1].prompt.outline[1].title, '确认后的标题')
      assert.equal(after.ledger.used, fail ? 300 : 600)
      assert.equal(after.ledger.cu, fail ? 0.025 : 0.05)
      assert.equal(after.ledger.pending, fail)
      assert.deepEqual([after.ledger.outline, after.ledger.slides], [1, 1])
      if (!fail) {
        await voiceSmoke(page, frame).catch(async (e) => {
          console.error(
            errors,
            await page.evaluate(() => window.sessions),
            (await frame.locator('body').innerText()).slice(-750),
          )
          throw e
        })
      }
      assert.deepEqual(errors, [])
      console.log(
        fail
          ? 'PASS timeout and reload block repeat billing'
          : 'PASS 3 slides, 2 requests, restored draft and usage',
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
