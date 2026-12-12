// ============================================================================
// scripts/verify-preview-style.mjs —— 编辑器实时预览样式回归
//
// 背景：预览容器曾只写 class="md-preview"，漏了 md-body。Markdown 元素
// 的排版样式（h1/p/blockquote/code/table…）全部挂在 .md-body 下，
// 所以预览里的标签只能套浏览器默认样式 —— 标题偏小、段落无间距、
// 引用没有左侧色条，看起来就像“实时渲染有误”。
//
// 本脚本防的是同一类问题：容器 class 与 CSS 选择器对不上。
// 运行：node scripts/verify-preview-style.mjs
// ============================================================================
import { JSDOM } from 'jsdom'
import { readFileSync } from 'node:fs'

const css = readFileSync('public/css/app.css', 'utf8')
const wikiJs = readFileSync('public/js/wiki.js', 'utf8')

let pass = 0, fail = 0
const check = (m, e, a) => String(e) === String(a) ? (pass++, console.log('  ✅', m)) : (fail++, console.log(`  ❌ ${m} (期望 ${e}) 实际: ${a}`))

console.log('=== 编辑器预览样式修复验证 ===')

// 1. 源码层面：预览容器必须同时带 md-preview 和 md-body
const m = wikiJs.match(/const preview = el\('div', \{ class: '([^']+)' \}\)/)
check('预览容器 class 已含 md-preview', true, m?.[1]?.includes('md-preview'))
check('预览容器 class 已含 md-body', true, m?.[1]?.includes('md-body'))
console.log('    实际:', m?.[1])

// 2. 样式层面：确认 .md-body 下确实定义了标题/段落/引用等规则
const needed = ['\\.md-body h1', '\\.md-body p', '\\.md-body blockquote', '\\.md-body code', '\\.md-body pre', '\\.md-body table', '\\.md-body img', '\\.md-body a']
for (const sel of needed) {
  check(`CSS 存在 ${sel.replace(/\\\\/g, '')} 规则`, true, new RegExp(sel + '\\s*[,{]').test(css))
}

// 3. 模拟真实预览：渲染后容器内应有 h1/p/blockquote，且容器同时具备两个类
const pdf = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' })
globalThis.window = pdf.window
globalThis.document = pdf.window.document
globalThis.DOMParser = pdf.window.DOMParser
globalThis.atob = (s) => Buffer.from(s, 'base64').toString('binary')
const { renderMarkdown } = await import('../public/js/markdown.js')

const container = document.createElement('div')
container.className = 'md-preview md-body'
renderMarkdown(container, '# 标题\n\n段落\n\n> 引用\n\n```js\nx\n```')
check('渲染出 h1', 1, container.querySelectorAll('h1').length)
check('渲染出 p', true, container.querySelectorAll('p').length > 0)
check('渲染出 blockquote', 1, container.querySelectorAll('blockquote').length)
check('渲染出 pre>code', 1, container.querySelectorAll('pre code').length)
check('容器同时具备 md-body（样式能生效）', true, container.classList.contains('md-body'))

console.log(`\n=== 通过 ${pass}，失败 ${fail} ===`)
process.exit(fail === 0 ? 0 : 1)
