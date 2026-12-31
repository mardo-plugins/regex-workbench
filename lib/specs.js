import {markdownStart, opening, closes} from './markdown.js'
import {splitPattern} from './parser.js'
import {prepare} from './evaluator.js'

function value(text) {
  text = text.trim()
  if (text.startsWith('"') && text.endsWith('"') && text.length > 1) return JSON.parse(text)
  if (text.startsWith("'") && text.endsWith("'") && text.length > 1) return text.slice(1,-1).replace(/''/g,"'")
  return text
}

export function parseSpec(source) {
  const spec = {pattern:null, flags:null, replace:null, tests:[]}
  let testing = false
  for (const line of source.split(/\r?\n/)) {
    const text = line.trim()
    if (!text || text.startsWith('#')) continue
    const m = /^(pattern|flags|replace|input|tests)\s*:(.*)$/i.exec(text)
    const assertion = /^(?:-\s+)?expect\s+(match|no[- ]match)(?:\s*:(.*)|\s(.+))$/i.exec(text)
    if (assertion) {
      spec.tests.push({input:value(assertion[2] ?? assertion[3]), expected:assertion[1].toLowerCase() === 'match'})
    } else if (!testing && spec.pattern === null && text.startsWith('/') && text.lastIndexOf('/') > 0) {
      Object.assign(spec, splitPattern(text))
    } else if (m) {
      const key = m[1].toLowerCase()
      testing = key === 'tests'
      if (testing && m[2].trim()) throw new SyntaxError('Put tests on separate lines')
      if (!testing) spec[key] = value(m[2])
    } else if (testing) {
      const test = /^(?:-\s+)?(pass|fail|true|false)\s*:(.*)$/i.exec(text)
      const sign = /^([+-])\s(.*)$/.exec(text)
      if (!test && !sign) throw new SyntaxError('Use pass: or fail: before each test')
      const input = value((test || sign)[2])
      spec.tests.push({input, expected:test ? /^(pass|true)$/i.test(test[1]) : sign[1] === '+'})
    } else throw new SyntaxError('Expected pattern, flags, replace or tests')
  }
  if (spec.pattern === null) throw new SyntaxError('Missing pattern')
  if (spec.flags === null) Object.assign(spec, splitPattern(spec.pattern))
  return spec
}

// Honor enclosing Markdown fences, including examples wrapped in a longer fence.
export function readSpecs(text, tolerant = false, {excluded, caret, limit = Infinity} = {}) {
  const specs = []
  const header = markdownStart(text)
  if (excluded && header.line > 1) excluded.push([0,header.offset])
  let fence = null, offset = header.offset, line = header.line - 1
  for (const raw of text.slice(offset).split('\n')) {
    const start = offset === 1 && !line ? 0 : offset
    offset += raw.length + 1
    line++
    const row = raw.endsWith('\r') ? raw.slice(0,-1) : raw
    if (fence) {
      if (closes(row,fence.fence)) {
        if (excluded) excluded.push([fence.start,Math.min(offset,text.length)])
        // Caret actions need only the first fence (fallback) and the one
        // containing the selection. Do not parse thousands of unrelated tests.
        const wanted = caret === undefined || !specs.length ||
          (caret >= fence.start && (caret < offset || caret === offset && offset === text.length))
        if (fence.regex && !excluded && wanted) {
          try {
            specs.push({...parseSpec(text.slice(fence.content,start)), line:fence.line,
              range:[fence.start, Math.min(offset,text.length)]})
          } catch (e) {
            const error = 'Fence on line ' + fence.line + ' · ' + e.message
            if (!tolerant) throw new SyntaxError(error)
            specs.push({line:fence.line,range:[fence.start, Math.min(offset,text.length)], tests:[], error})
          }
        }
        if (specs.length >= limit) return specs
        fence = null
      }
    } else {
      if (row.trimStart().startsWith('>')) {
        if (excluded) excluded.push([start,offset])
        continue
      }
      const marker = opening(row)
      if (marker) fence = {start, line, content:offset, fence:marker.fence, regex:marker.language === 'regex'}
    }
  }
  if (excluded && fence) excluded.push([fence.start,text.length])
  if (!excluded && fence?.regex) {
    const error = 'Unclosed regex fence on line ' + fence.line
    if (!tolerant) throw new SyntaxError(error)
    specs.push({line:fence.line,range:[fence.start,text.length], tests:[], error})
  }
  return specs
}

export function runSpec(spec) {
  const work = runSpecSteps(spec)
  let step
  do { step = work.next() } while (!step.done)
  return step.value
}

export function* runSpecSteps(spec, displayLimit = Infinity) {
  const plan = prepare(spec.pattern, spec.flags)
  if (spec.tests.length > 256) throw new RangeError('Use at most 256 tests per fence')
  if (!plan.guard.safe) return {guard:plan.guard, passed:0, failed:spec.tests.length, results:[]}
  const results = []
  let passed = 0, slots = 0
  for (const t of spec.tests) {
    const result = plan.run(t.input, spec.replace)
    const pass = t.expected === result.matched
    if (pass) passed++
    if (slots < displayLimit) results.push({...t, ...result, pass})
    slots += 1 + result.matches.length * (1 + plan.ast.captures)
    if (spec.tests.length > 8 || slots >= 256) yield
  }
  return {guard:plan.guard, passed, failed:spec.tests.length - passed, results}
}
