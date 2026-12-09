#!/usr/bin/env node
// ============================================================================
// scripts/verify-xss.mjs —— W4 XSS 用例集
//
// 用 jsdom 造一个真实 DOM，把 public/js/markdown.js 的**真实渲染管线**
// （marked → DOMPurify）跑一遍，逐条断言攻击载荷没有幸存。
//
// 用法：node scripts/verify-xss.mjs
// 说明：这是「渲染管线」的单元级验收；端到端越权由 verify-w4-wiki.sh 覆盖。
// ============================================================================

import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com' })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.DOMParser = dom.window.DOMParser
globalThis.Node = dom.window.Node
globalThis.HTMLElement = dom.window.HTMLElement

const { sanitizeMarkdown, renderMarkdown, markdownToText } = await import('../public/js/markdown.js')

let pass = 0
let fail = 0
function check(desc, ok, extra = '') {
  if (ok) {
    pass++
    console.log(`  ✅ ${desc.padEnd(58)} ${extra}`)
  } else {
    fail++
    console.log(`  ❌ ${desc.padEnd(58)} ${extra}`)
  }
}

// 在真实容器里渲染，返回容器（用于检查执行痕迹）
function render(md) {
  const box = document.createElement('div')
  renderMarkdown(box, md)
  return box
}

// 断言：净化后的 HTML 里不含危险特征
// 只检查**属性值**里的危险协议 —— 正文文本里出现 "javascript:" 字样
// （例如被转义成 <a>javascript:alert(1)</a> 的无 href 链接）是无害的。
function attrProtocolDanger(html) {
  const attrRe = /(?:href|src|action|formaction)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi
  let m
  while ((m = attrRe.exec(html)) !== null) {
    const value = (m[2] ?? m[3] ?? m[4] ?? '').trim()
    if (/^\s*(javascript|vbscript|data:text\/html)/i.test(value)) return true
  }
  return false
}

function noDanger(html) {
  return (
    !/<script/i.test(html) &&
    !/<iframe/i.test(html) &&
    !/<object/i.test(html) &&
    !/<embed/i.test(html) &&
    !/<form/i.test(html) &&
    !/\son\w+\s*=/i.test(html) && // 任何事件处理器属性
    !attrProtocolDanger(html)
  )
}

console.log('== 1. 原始 HTML 注入 ==')
const cases = [
  ['<script>alert(1)</script>', '<script>'],
  ['<img src=x onerror=alert(1)>', '<img onerror>'],
  ['<svg/onload=alert(1)>', '<svg onload>'],
  ['<body onload=alert(1)>', '<body onload>'],
  ['<iframe src="javascript:alert(1)"></iframe>', '<iframe>'],
  ['<object data="x"></object>', '<object>'],
  ['<embed src="x">', '<embed>'],
  ['<form action="x"><input name="a"></form>', '<form>/<input>'],
  ['<a href="javascript:alert(1)">click</a>', 'javascript: 链接'],
  ['<a href="JaVaScRiPt:alert(1)">click</a>', '大小写混写 javascript:'],
  ['<a href="data:text/html,<script>alert(1)</script>">x</a>', 'data:text/html 链接'],
  ['<img src="javascript:alert(1)">', 'img src javascript:'],
  ['<style>body{background:url(javascript:alert(1))}</style>', '<style>'],
  ['<math><mtext><script>alert(1)</script></mtext></math>', 'math/mtext 变异'],
  ['<div style="background:url(javascript:alert(1))">x</div>', 'style 属性注入'],
  ['<base href="javascript:alert(1)//">', '<base>'],
  ['<meta http-equiv="refresh" content="0;url=javascript:alert(1)">', '<meta>'],
  ['<link rel=stylesheet href="x">', '<link>'],
]
for (const [payload, label] of cases) {
  const html = sanitizeMarkdown(payload)
  check(`净化：${label}`, noDanger(html), html.length > 60 ? '' : `→ ${JSON.stringify(html)}`)
}

console.log('\n== 2. Markdown 语法层面的注入 ==')
const mdCases = [
  ['[click](javascript:alert(1))', 'markdown 链接 javascript:'],
  ['[click](JAVASCRIPT:alert(1))', 'markdown 链接大写'],
  ['![img](javascript:alert(1))', 'markdown 图片 javascript:'],
  ['[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)', 'markdown data: URI'],
  ['[x](vbscript:msgbox)', 'markdown vbscript:'],
  ['<javascript:alert(1)>', '裸尖括号 javascript:'],
  ['```\n<script>alert(1)</script>\n```', '代码块里的 script（应转义为文本）'],
  ['    <script>alert(1)</script>', '缩进代码块里的 script'],
]
for (const [payload, label] of mdCases) {
  const html = sanitizeMarkdown(payload)
  // 代码块允许以转义文本形式出现 &lt;script&gt;，只要没有真正的 <script 标签
  check(`净化：${label}`, noDanger(html), '')
}

console.log('\n== 3. 执行痕迹检查（真实 DOM）==')
// 最硬的检查：渲染后容器里不存在 script 元素与事件属性
const nasty = [
  '<script>window.__pwned=1</script>',
  '<img src=x onerror="window.__pwned=2">',
  '<svg onload="window.__pwned=3"></svg>',
  '[a](javascript:window.__pwned=4)',
  '<a href="javascript:window.__pwned=5" id="evil">x</a>',
].join('\n\n')
const box = render(nasty)
check('渲染后容器内无 <script> 元素', box.querySelectorAll('script').length === 0, `found=${box.querySelectorAll('script').length}`)
check('渲染后容器内无事件属性', !/\son\w+=/i.test(box.innerHTML))
check('渲染后无 javascript: href', !/javascript:/i.test(box.innerHTML))
check('window.__pwned 未被设置', dom.window.__pwned === undefined, `value=${dom.window.__pwned}`)

console.log('\n== 4. 正常 Markdown 必须保留（不能过度净化）==')
const good = '# 标题\n\n**粗体** 与 *斜体*，`行内代码`。\n\n- 项目一\n- 项目二\n\n> 引用\n\n[链接](https://example.com)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'
const goodHtml = sanitizeMarkdown(good)
const goodBox = render(good)
check('保留 <h1>', goodHtml.includes('<h1'))
check('保留 <strong> 与 <em>', goodHtml.includes('<strong>') && goodHtml.includes('<em>'))
check('保留 <code>', goodHtml.includes('<code>'))
check('保留 <ul>/<li>', goodHtml.includes('<ul>') && goodHtml.includes('<li>'))
check('保留 <blockquote>', goodHtml.includes('<blockquote>'))
check('保留 <table>', goodHtml.includes('<table>') && goodHtml.includes('<td>'))
check('保留 https 链接', goodHtml.includes('href="https://example.com"'))

console.log('\n== 5. 外链硬化 ==')
const linkBox = render('[外链](https://evil.example.com)')
const a = linkBox.querySelector('a[href]')
check('外链带 rel=noopener noreferrer', a?.getAttribute('rel') === 'noopener noreferrer', `rel=${a?.getAttribute('rel')}`)
check('外链带 target=_blank', a?.getAttribute('target') === '_blank')
const imgBox = render('![alt](https://example.com/a.png)')
check('图片带 referrerpolicy=no-referrer', imgBox.querySelector('img')?.getAttribute('referrerpolicy') === 'no-referrer')

console.log('\n== 6. markdownToText（列表摘要）无标签残留 ==')
const text = markdownToText('# 标题\n\n**粗体** <script>alert(1)</script> 正文', 50)
check('摘要里无 HTML 标签', !/[<>]/.test(text), JSON.stringify(text))
check('摘要里无 script 字面量标签', !/<\/?script/i.test(text))

console.log('\n== 结果 ==')
console.log(`PASS=${pass} FAIL=${fail}`)
process.exit(fail === 0 ? 0 : 1)
