// Approximate possible first and last characters. A wildcard denotes unknown
// characters too, so unfamiliar Unicode sets can only make the guard stricter.
const ANY = null
const digits = '0123456789'
const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
const word = digits + letters + '_'
const space = ' \r\n\t\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'
function union(a,b) {
  if (a === '' || a === b) return b
  if (b === '') return a
  if (a?.except !== undefined || b?.except !== undefined) {
    if (a?.except === b?.except) return a
    return ANY
  }
  if (a === ANY || b === ANY || a.length + b.length > 384) return ANY
  return a + b
}
function overlaps(a,b) {
  if (a === '' || b === '') return false
  if (a === ANY || b === ANY) return true
  if (a.except !== undefined) {
    if (b.except !== undefined) return true
    for (const ch of b) if (!a.except.includes(ch)) return true
    return false
  }
  if (b.except !== undefined) return overlaps(b,a)
  // The placeholder for a Unicode letter also overlaps explicit CJK letters.
  if (a.includes('\ufffc') && /\p{L}/u.test(b) || b.includes('\ufffc') && /\p{L}/u.test(a)) return true
  for (const ch of a) if (b.includes(ch)) return true
  return false
}

function alphabet(n, fold) {
  // Outside ASCII keep literal sets conservative. A placeholder represents
  // non-ASCII letters, which cannot overlap ECMAScript whitespace.
  if (n.type === 'Property' && !n.negated && /^(?:L|Letter|Lu|Ll|Uppercase_Letter|Lowercase_Letter)$/.test(n.name)) return letters + '\ufffc'
  if (n.type === 'Literal') {
    if (n.value.codePointAt(0) > 127) return fold || !n.value.isWellFormed() ? ANY : n.value
    return fold ? n.value.toLowerCase() + n.value.toUpperCase() : n.value
  }
  if (n.type === 'Escape') {
    const set = {d:digits, w:word, s:space}[n.kind.toLowerCase()]
    return n.kind === n.kind.toLowerCase() ? set : {except:set}
  }
  if (n.type === 'Range') {
    const a = n.from.value.codePointAt(0), b = n.to.value.codePointAt(0)
    if (b > 127) return ANY
    let chars = ''
    for (let i = a; i <= b; i++) chars += String.fromCodePoint(i)
    return fold ? chars.toLowerCase() + chars.toUpperCase() : chars
  }
  if (n.type === 'CharacterClass' && !n.negated) {
    return n.elements.reduce((set, part) => union(set, alphabet(part, fold)), '')
  }
  // A delimiter excluded by a simple class separates runs, as in ([^,]+),([^,]+).
  if (n.type === 'CharacterClass' && n.negated && n.elements.every(x => x.type === 'Literal' || x.type === 'Range')) {
    const excluded = n.elements.reduce((set, part) => union(set, alphabet(part, fold)), '')
    if (excluded !== ANY) return {except:excluded}
  }
  return ANY
}

function unit(first, nullable = false, fixed = null) {
  return {first, last:first, chars:first, variableChars:'', nullable, fixed, flexible:false, ambiguous:false, broad:false,
    reference:false, longRun:false, openRepeat:false, cost:1, branches:1}
}
function edge(items, side) {
  let chars = ''
  for (const item of items) {
    chars = union(chars, item[side])
    if (!item.nullable) break
  }
  return chars
}
function prefixConflict(a,b) {
  if (a.nullable || b.nullable) return true
  if (a.fixed !== null && b.fixed !== null) return a.fixed.startsWith(b.fixed) || b.fixed.startsWith(a.fixed)
  return overlaps(a.first,b.first)
}

function containsStrings(n) {
  return n.type === 'StringSet' || (n.type === 'CharacterClass' && n.elements.some(containsStrings))
}

export function analyzeComplexity(ast) {
  const issues = []
  const fold = ast.flags.includes('i') || /\(\?[ims-]*i[ims-]*:/.test(ast.source)
  let repeats = 0, assertions = 0, backrefs = 0, variableRepeats = 0
  function flag(n, code, message) {
    if (issues.length < 12) issues.push({code, message, range:[n.start,n.end]})
  }
  function visit(n) {
    if (n.type === 'Group') {
      const body = visit(n.body)
      if (/look/i.test(n.kind)) {
        assertions++
        const empty = unit('', true, '')
        return {...empty, cost:body.cost, branches:body.branches, reference:true}
      }
      return body
    }
    if (n.type === 'Anchor') return unit('', true, '')
    if (n.type === 'Backreference') {
      backrefs++
      return {...unit(ANY, true), reference:true}
    }
    if (n.type === 'Quantifier') {
      const b = visit(n.body), count = n.max === null ? Infinity : n.max
      const variable = n.min !== count
      repeats++
      if (variable) variableRepeats++
      if (n.min > 10000 || (n.max !== null && n.max > 10000)) flag(n,'repeat-limit','Repetition bound exceeds 10,000.')
      if (count > 1) {
        if (b.ambiguous) flag(n,'ambiguous-choice','Repeated alternatives can consume the same prefix.')
        if (b.nullable) flag(n,'empty-loop','A repeated branch can match an empty string.')
        // A variable inner run can absorb the boundary in either order,
        // e.g. (ab(ab)+)+ or (a(ba)*b)+. Comparing endpoints alone misses both.
        const crosses = overlaps(b.first,b.variableChars) && overlaps(b.last,b.variableChars)
        if (b.flexible && (crosses || b.openRepeat || b.broad || overlaps(b.first,b.last))) {
          flag(n,'nested-repeat','Nested repetitions can divide the same text in several ways.')
        }
        if (b.reference) flag(n,'repeated-assertion','Repeated backreferences or lookarounds have unpredictable cost.')
      }
      return {...b, nullable:n.min === 0 || b.nullable, fixed:null, flexible:variable || b.flexible,
        variableChars:variable ? b.chars : b.variableChars,
        openRepeat:variable || b.openRepeat,
        longRun:b.longRun || count - n.min > 16,
        broad:b.broad || (variable && (typeof b.first !== 'string' || typeof b.last !== 'string')),
        cost:Math.min(1e9, b.cost * (n.max === null ? Math.max(1,n.min) : count)),
        branches:Math.min(1e9, b.branches * (n.max === null ? 2 : count-n.min+1))}
    }
    if (n.type === 'Sequence' || n.type === 'Alternation') {
      const alt = n.type === 'Alternation'
      const nodes = alt ? n.alternatives : n.terms
      const parts = nodes.map(visit)
      const result = unit('', alt ? parts.some(x => x.nullable) : parts.every(x => x.nullable))
      result.chars = parts.reduce((set,x) => union(set,x.chars), '')
      result.variableChars = parts.reduce((set,x) => union(set,x.variableChars), '')
      result.flexible = parts.some(x => x.flexible)
      result.longRun = parts.some(x => x.longRun)
      result.reference = parts.some(x => x.reference)
      result.broad = parts.some(x => x.broad)
      result.ambiguous = parts.some(x => x.ambiguous)
      result.cost = parts.reduce((sum, x) => sum + x.cost, 0)
      if (alt) {
        result.openRepeat = parts.some(x => x.openRepeat)
        result.first = parts.reduce((s,x) => union(s,x.first), '')
        result.last = parts.reduce((s,x) => union(s,x.last), '')
        result.branches = parts.reduce((sum,x) => sum+x.branches, 0)
        // Bound comparison work even for a pattern containing thousands of bars.
        if (parts.length > 64) result.ambiguous = true
        else for (let i = 0; i < parts.length; i++) {
          for (let j = 0; j < i; j++) if (prefixConflict(parts[i],parts[j])) result.ambiguous = true
        }
      } else {
        // If the entire body can be a single flexible run, outer repeats
        // can repartition it, even when the end letters differ: ((ab)+)+.
        const required = parts.filter(x => !x.nullable)
        result.openRepeat = required.length < 2 && (required.length ? required[0].openRepeat : result.flexible)
        result.first = edge(parts, 'first')
        result.last = edge(parts.slice().reverse(), 'last')
        result.branches = parts.reduce((n,x) => Math.min(1e9, n*x.branches), 1)
        if (parts.every(x => x.fixed !== null)) result.fixed = parts.map(x => x.fixed).join('')
        let tail = '', longTail = false
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i]
          if (part.flexible && overlaps(tail, part.first)) {
            result.ambiguous = true
            if (longTail || part.longRun) flag(nodes[i], 'overlapping-repeat', 'Neighboring repetitions can compete for the same characters.')
          }
          // A delimiter only separates runs if the earlier run cannot eat it.
          // For example, the middle "a" in a+aa+ does not separate the runs.
          if (!part.nullable && !overlaps(tail, part.first)) { tail = ''; longTail = false }
          if (part.flexible) {
            tail = union(tail, part.openRepeat ? union(part.first,part.last) : part.last)
            longTail = longTail || part.longRun
          }
        }
      }
      return result
    }
    // Lowercasing alone misses Unicode simple case folds such as ſ and s.
    // Use the conservative alphabet for non-ASCII case-insensitive literals.
    const fixed = n.type === 'Literal' && !(fold && n.value.codePointAt(0) > 127)
      ? (fold ? n.value.toLowerCase() : n.value) : null
    const atom = unit(alphabet(n, fold), false, fixed)
    if (containsStrings(n)) atom.ambiguous = true
    return atom
  }
  const stats = visit(ast.body)
  if (stats.cost > 20000 || stats.branches > 4096 || repeats > 64 || assertions > 12 || backrefs > 16 || ast.captures > 128) {
    flag(ast,'work-limit','Pattern exceeds the interactive work budget.')
  }
  // Unanchored variable-width searches and lookarounds can rescan suffixes.
  const inputLimit = assertions || backrefs ? 2048 : variableRepeats ? 4096 : 32768
  return {safe:issues.length === 0, issues, inputLimit, repeats, assertions, backrefs}
}
