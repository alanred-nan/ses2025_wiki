// ============================================================================
// public/js/markdown.js —— Markdown 渲染管线（唯一允许写 innerHTML 的地方）
//
// 契约：docs/api-contract.md §4.3 / §13
// 依据：concept/Structure.md §8、Implementation.md W4「渲染管线」
//
//   原始 Markdown ──marked.parse──▶ 不可信 HTML ──DOMPurify.sanitize──▶ 安全 HTML
//
// 三条铁律：
//   1. **只走 marked → DOMPurify 这一条路**。任何绕过 sanitize 直接 innerHTML
//      的写法都等于开了一个存储型 XSS 口子 —— 正文是任何 co-creator 都能写的。
//   2. 白名单而非黑名单（ALLOWED_TAGS / ALLOWED_ATTR）。DOMPurify 默认已经很严，
//      这里进一步收窄到「Markdown 实际会产出」的标签集合。
//   3. 所有外链强制 rel="noopener noreferrer"，并禁掉非 http(s)/mailto 协议，
//      防 javascript: / data: URI。
//
// vendor 说明：Cloudflare Assets 只发布 public/ 下的文件，因此 marked 与
// DOMPurify 的**浏览器 ESM 构建**被复制到 public/vendor/（版本与
// package.json 一致；升级依赖时需同步这两个文件）。
// ============================================================================

import { marked } from '../vendor/marked.esm.js'
import DOMPurify from '../vendor/purify.es.mjs'

// ---------------------------------------------------------------------------
// 白名单（从窄到宽：只放 Markdown 常规产出的标签）
// ---------------------------------------------------------------------------

const ALLOWED_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr',
  'strong', 'em', 'del', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li',
  'a',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'img',
]

const ALLOWED_ATTR = ['href', 'title', 'src', 'alt', 'class', 'rel', 'target', 'colspan', 'rowspan', 'align']

// 只允许这些协议出现在 href/src 里（DOMPurify 会用这个列表做协议白名单）
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------

// 不用 GFM 的原始 HTML 直通：marked 默认会把 Markdown 里的 HTML 原样带出来，
// 真正的过滤在 DOMPurify，但关掉能少一层「看起来安全」的错觉。
marked.setOptions({ gfm: true, breaks: false })

const PURIFY_CONFIG = {
  ALLOWED_TAGS,
  ALLOWED_ATTR,
  ALLOWED_URI_REGEXP,
  // 禁止 <script>/<style> 内容被保留成文本节点
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'link', 'meta', 'base'],
  FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style', 'srcset', 'formaction', 'xlink:href'],
  // 不动用户正文里的相对链接
  ALLOW_DATA_ATTR: false,
  KEEP_CONTENT: true,
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

/**
 * 把 Markdown 渲染成**已净化**的 HTML 字符串。
 *
 * @param {string} markdown 用户提交的原始 Markdown
 * @returns {string} 可直接安全赋给 innerHTML 的字符串
 */
export function sanitizeMarkdown(markdown) {
  const source = typeof markdown === 'string' ? markdown : ''
  const rawHtml = marked.parse(source)
  return DOMPurify.sanitize(rawHtml, PURIFY_CONFIG)
}

/**
 * 渲染后处理：给所有外链补 rel / target。
 * 必须在 sanitize **之后**做 —— 否则 DOMPurify 可能把 rel 当作不允许的属性剥掉。
 *
 * @param {HTMLElement} container 已写入净化后 HTML 的容器
 */
export function hardenLinks(container) {
  for (const a of container.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? ''
    // 双保险：即便 DOMPurify 放过了，这里再拦一次 javascript:/data:
    if (/^\s*(javascript|data|vbscript):/i.test(href)) {
      a.removeAttribute('href')
      continue
    }
    if (/^https?:\/\//i.test(href)) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
    }
  }
  // 图片不允许拖出跨站请求的额外属性
  for (const img of container.querySelectorAll('img')) {
    img.setAttribute('loading', 'lazy')
    img.setAttribute('referrerpolicy', 'no-referrer')
  }
}

/**
 * 一步到位：把 Markdown 渲染到容器里。
 * 这是全站**唯一**应该写 markdown 内容的地方。
 *
 * @param {HTMLElement} container
 * @param {string} markdown
 */
export function renderMarkdown(container, markdown) {
  container.innerHTML = sanitizeMarkdown(markdown)
  hardenLinks(container)
}

/** 纯文本预览（列表摘要用）：渲染后取文本，不保留任何标签。 */
export function markdownToText(markdown, maxLength = 140) {
  const source = typeof markdown === 'string' ? markdown : ''
  const rawHtml = marked.parse(source)
  const safe = DOMPurify.sanitize(rawHtml, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] })
  // DOMParser 解析净化后的字符串 → 取纯文本（此时已无线程外的脚本风险）
  const doc = new DOMParser().parseFromString(safe, 'text/html')
  const text = (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
}
