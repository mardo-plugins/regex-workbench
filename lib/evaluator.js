import {parseRegex} from './parser.js'
import {analyzeComplexity} from './guard.js'

function nextPosition(s, i) {
  return i + (s.codePointAt(i) > 0xffff ? 2 : 1)
}

function matchLimit(ast) {
  return Math.min(512, Math.floor(4096 / (ast.captures+1)))
}

function substitute(template, m) {
  let result = ''
  for (let i = 0; i < template.length; i++) {
    const c = template[i]
    if (c !== '$' || i === template.length - 1) { result += c; continue }
    const key = template[i+1]
    if (key === '$') result += '$'
    else if (key === '&') result += m[0]
    else if (key === '`') result += m.input.slice(0,m.index)
    else if (key === "'") result += m.input.slice(m.index + m[0].length)
    else if (key === '<' && m.groups !== undefined) {
      const end = template.indexOf('>', i+2)
      if (end < 0) { result += '$'; continue }
      result += m.groups[template.slice(i+2,end)] ?? ''
      if (result.length > 131072) throw new RangeError('Replacement preview too long')
      i = end
      continue
    } else if (/\d/.test(key)) {
      let group = Number(key)
      const next = template[i+2]
      if (next && /\d/.test(next) && group*10 + Number(next) < m.length) {
        group = group*10 + Number(next)
        if (group) i++
      }
      if (!group || group >= m.length) { result += '$'; continue }
      result += m[group] ?? ''
    } else { result += '$'; continue }
    i++
    if (result.length > 131072) throw new RangeError('Replacement preview too long')
  }
  return result
}

function captureNames(n, out) {
  if (n.type === 'Group' && n.name) out[n.index] = n.name
  if (n.body) captureNames(n.body, out)
  if (n.terms || n.alternatives) for (const child of n.terms || n.alternatives) captureNames(child, out)
}

function record(m, names) {
  const captures = [], named = Object.create(null), groups = []
  for (let i = 1; i < m.length; i++) {
    const text = m[i] ?? null, name = names[i] || null
    groups.push(text)
    if (name) named[name] = m.groups[name] ?? null
    captures.push({index:i, name, text, range:m.indices[i] || null})
  }
  return {text:m[0], range:[m.index,m.index + m[0].length], groups, named, captures}
}

// Some Apple JSC builds drop the negation of nested Unicode-set operands.
// Express each complement as a difference from the full code point range,
// including negated properties and chains with more than two operands.
function matcherSource(ast) {
  if (!ast.flags.includes('v') || !/\[\^|\\[PDSW]/.test(ast.source)) return ast.source
  const complement = set => '[[\\u{0}-\\u{10FFFF}]--' + set + ']'
  function emit(n, inSet = false) {
    if (n.type === 'CharacterClass') {
      const body = n.elements.map(child => emit(child, true)).join('')
      if (inSet && n.negated) return complement('[' + body + ']')
      return (n.negated ? '[^' : '[') + body + ']'
    }
    if (inSet && n.type === 'Property' && n.negated) return complement('\\p{' + n.name + '}')
    if (inSet && n.type === 'Escape' && /[DSW]/.test(n.kind)) return complement(n.raw.toLowerCase())
    const children = n.body ? [n.body] : n.alternatives || n.terms
    if (!children) return n.raw
    let cursor = n.start, result = ''
    for (const child of children) {
      result += ast.source.slice(cursor,child.start) + emit(child)
      cursor = child.end
    }
    return result + ast.source.slice(cursor,n.end)
  }
  return emit(ast)
}

// A top-level literal run is mandatory in every match. Rejecting an
// absent run up front avoids rescanning every suffix of a long near miss.
// Decline this optimization for legacy escapes or case folding.
function requiredText(ast) {
  if (ast.flags.includes('i') || ast.body.type !== 'Sequence' || ast.source.includes('\\')) return ''
  let part = '', longest = ''
  for (const node of ast.body.terms) {
    if (node.type === 'Literal') part += node.value
    else part = ''
    if (part.length > longest.length) longest = part
  }
  return longest
}

export function prepare(pattern, flags = '') {
  const ast = parseRegex(pattern, flags), guard = analyzeComplexity(ast)
  const names = []
  captureNames(ast, names)
  // Only safe patterns get an executable matcher. Keep it private to this plan.
  const source = guard.safe ? matcherSource(ast) : ''
  const indexed = flags.includes('d') ? flags : flags + 'd'
  const normal = guard.safe ? new RegExp(source, indexed) : null
  let sticky
  const maxMatches = matchLimit(ast)
  const required = guard.safe && guard.repeats ? requiredText(ast) : ''
  function run(input, replacement = null, remaining = maxMatches) {
    if (!normal) throw new Error('Blocked before matching. ' + guard.issues.map(i => i.message).join(' '))
    if (typeof input !== 'string' || input.length > guard.inputLimit) throw new RangeError('Subject limit for this pattern is ' + guard.inputLimit + ' UTF-16 units')
    if (replacement !== null && (typeof replacement !== 'string' || replacement.length > 1024)) {
      throw new RangeError('Replacement limit is 1,024 UTF-16 units')
    }
    if (required && !input.includes(required)) {
      return {matches:[], matched:false, truncated:false, preview:replacement === null ? null : input}
    }
    // Try full code-point boundaries explicitly. A nonsticky Unicode search
    // can skip candidates following surrogate pairs on Apple JavaScriptCore.
    const scan = !normal.sticky && /[uv]/.test(flags) && /[\ud800-\udbff]/.test(input)
    if (scan && !sticky) sticky = new RegExp(source, indexed + 'y')
    const re = scan ? sticky : normal
    re.lastIndex = 0
    let m, preview = '', end = 0, truncated = false
    const matches = [], limit = Number.isInteger(remaining) ? Math.min(maxMatches, remaining) : maxMatches
    while (re.lastIndex <= input.length) {
      const at = re.lastIndex
      m = re.exec(input)
      if (!m) {
        if (!scan) break
        re.lastIndex = nextPosition(input, at)
        continue
      }
      if (matches.length >= limit) { truncated = true; break }
      matches.push(record(m, names))
      if (replacement !== null) {
        preview += input.slice(end, m.index) + substitute(replacement, m)
        end = m.index + m[0].length
        if (preview.length > 131072) throw new RangeError('Replacement preview too long')
      }
      if (!re.global) break
      if (m[0] === '') re.lastIndex = nextPosition(input, re.lastIndex)
    }
    if (replacement !== null && !truncated) {
      preview += input.slice(end)
      if (preview.length > 131072) throw new RangeError('Replacement preview too long')
    }
    return {matches, matched:matches.length !== 0, truncated,
      preview:replacement === null || truncated ? null : preview}
  }
  return {ast, guard, run}
}

export function evaluate(pattern, flags, input, replacement = null) {
  return prepare(pattern, flags).run(input, replacement)
}

// Keep subject-local ranges for previews and also report absolute editor offsets.
export function matchLines(plan, text, replacement = null, skip = []) {
  const work = matchLineSteps(plan, text, replacement, skip)
  let step
  do { step = work.next() } while (!step.done)
  return step.value
}

export function* matchLineSteps(plan, text, replacement = null, skip = []) {
  if (text.length > 96000) throw new RangeError('Select a note under 96,000 UTF-16 units')
  const rows = []
  const limit = matchLimit(plan.ast)
  let offset = 0, line = 0, skipped = 0, count = 0, block = 0, examined = 0
  for (const raw of text.split('\n')) {
    const start = offset
    line++
    offset += raw.length + 1
    while (block < skip.length && start >= skip[block][1]) block++
    if (block < skip.length && skip[block][0] <= start) continue
    const bom = !start && raw.startsWith('\ufeff') ? 1 : 0
    const input = raw.slice(bom, raw.endsWith('\r') ? -1 : undefined)
    if (input.length > plan.guard.inputLimit) { skipped++; continue }
    if (++examined > 4000 || count >= limit) return {rows, skipped, truncated:true}
    if (examined % 32 === 0 || input.length > 1024) yield
    const result = plan.run(input, replacement, limit-count)
    if (result.matched) {
      for (const m of result.matches) {
        m.documentRange = m.range.map(i => i + start + bom)
        // A non-Unicode expression may deliberately match one UTF-16 unit.
        // Keep that exact result, but never send a split pair to doc.select.
        m.selectable = !m.range.some(i => i > 0 && i < input.length && input.codePointAt(i-1) > 0xffff)
      }
      rows.push({line, start:start+bom, input, ...result})
      count += result.matches.length
      if (result.truncated) return {rows, skipped, truncated:true}
    }
  }
  return {rows, skipped, truncated:false}
}
