// All spans in this tree use half-open UTF-16 offsets into the original source.
export const flagNames = {
  g:'find all matches', i:'ignore case', m:'line anchors', s:'dot includes line breaks',
  u:'Unicode code points', v:'Unicode sets', d:'capture indices', y:'sticky at the current offset'
}
const hex = /^[\da-f]+$/i
function decodedName(name) {
  return name.replace(/\\u(?:\{([\da-f]+)\}|([\da-f]{4}))/gi, (_, a, b) => String.fromCodePoint(parseInt(a || b,16)))
}

// Without u/v, \k is an identity escape unless the pattern declares a
// named capture. Include forward declarations, excluding classes and lookbehind.
function hasNamedGroup(source) {
  let inSet = false
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\\') { i++; continue }
    if (source[i] === '[') inSet = true
    else if (source[i] === ']') inSet = false
    else if (!inSet && source.startsWith('(?<',i) && !['=','!'].includes(source[i+3])) return true
  }
  return false
}

class Parser {
  constructor(source, flags) {
    this.s = source
    this.u = flags.includes('u') || flags.includes('v')
    this.v = flags.includes('v')
    this.namedReferences = this.u || (source.includes('\\k') && hasNamedGroup(source))
    this.i = 0
    this.depth = 0
    this.count = 0
    this.refs = []
  }
  get ch() { return this.s[this.i] }
  get done() { return this.i >= this.s.length }
  fail(msg) { throw new SyntaxError(msg + ' at offset ' + this.i) }
  enter() { if (++this.depth > 64) this.fail('Nesting limit exceeded') }
  take(ch) {
    if (!this.s.startsWith(ch, this.i)) return false
    this.i += ch.length
    return true
  }
  readTo(ch) {
    const end = this.s.indexOf(ch, this.i)
    if (end < 0) this.fail('Missing ' + ch)
    const value = this.s.slice(this.i, end)
    this.i = end + 1
    return value
  }
  node(type, start, props) {
    return {type, start, end:this.i, raw:this.s.slice(start, this.i), ...props}
  }
  literal() {
    const start = this.i
    const value = this.u ? String.fromCodePoint(this.s.codePointAt(this.i)) : this.ch
    this.i += value.length
    return this.node('Literal', start, {value})
  }
  disjunction() {
    const start = this.i, alternatives = []
    do {
      const begin = this.i, terms = []
      while (!this.done && this.ch !== ')' && this.ch !== '|') {
        const atom = this.atom()
        terms.push(this.repeat(atom))
      }
      alternatives.push(this.node('Sequence', begin, {terms}))
    } while (this.take('|'))
    return alternatives.length === 1 ? alternatives[0] : this.node('Alternation', start, {alternatives})
  }
  atom() {
    const start = this.i
    if (this.take('(')) return this.group(start)
    if (this.take('[')) return this.characterClass(start)
    if (this.take('\\')) return this.escape(start, false)
    if (this.take('.')) return this.node('Dot', start)
    if (this.take('^') || this.take('$')) return this.node('Anchor', start, {kind:this.s[start]})
    if ('*+?'.includes(this.ch)) this.fail('Nothing to repeat')
    return this.literal()
  }
  group(start) {
    this.enter()
    let kind = 'capture', name = null, modifiers = ''
    if (this.take('?')) {
      if (this.take(':')) kind = 'noncapture'
      else if (this.take('=')) kind = 'lookahead'
      else if (this.take('!')) kind = 'negativeLookahead'
      else if (this.take('<=')) kind = 'lookbehind'
      else if (this.take('<!')) kind = 'negativeLookbehind'
      else if (this.take('<')) name = decodedName(this.readTo('>'))
      else if (/[ims-]/.test(this.ch || '')) {
        modifiers = this.readTo(':')
        kind = 'noncapture'
      } else this.fail('Unknown group prefix')
    }
    const index = kind === 'capture' ? ++this.count : null
    const body = this.disjunction()
    if (!this.take(')')) this.fail('Unclosed group')
    this.depth--
    return this.node('Group', start, {kind, index, name, modifiers, body})
  }
  repeat(body) {
    let min, max
    if (this.take('*')) { min = 0; max = null }
    else if (this.take('+')) { min = 1; max = null }
    else if (this.take('?')) { min = 0; max = 1 }
    else if (this.ch === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(this.s.slice(this.i))
      if (!m) return body
      this.i += m[0].length
      min = Number(m[1])
      max = m[2] === undefined ? min : m[2] === '' ? null : Number(m[2])
      if (max !== null && min > max) this.fail('Reversed repetition range')
    } else return body
    if (body.type === 'Anchor') this.fail('Cannot repeat an anchor')
    const greedy = !this.take('?')
    return this.node('Quantifier', body.start, {min, max, greedy, body})
  }
  characterClass(start) {
    this.enter()
    const negated = this.take('^'), elements = []
    while (!this.done && this.ch !== ']') {
      const at = this.i
      if (this.v && (this.take('&&') || this.take('--'))) {
        elements.push(this.node('SetOperator', at))
        continue
      }
      const from = this.classAtom()
      if (this.ch === '-' && this.s[this.i+1] !== ']' && !(this.v && this.s[this.i+1] === '-')) {
        const dash = this.i++
        const to = this.classAtom()
        if (from.type === 'Literal' && to.type === 'Literal') {
          elements.push(this.node('Range', at, {from, to}))
        } else {
          elements.push(from, {type:'Literal', value:'-', raw:'-', start:dash, end:dash + 1}, to)
        }
      } else elements.push(from)
    }
    if (!this.take(']')) this.fail('Unclosed character class')
    this.depth--
    return this.node('CharacterClass', start, {negated, elements})
  }
  classAtom() {
    if (this.done) this.fail('Missing class operand')
    const start = this.i
    if (this.take('\\')) return this.escape(start, true)
    if (this.v && this.take('[')) return this.characterClass(start)
    return this.literal()
  }
  escape(start, inClass) {
    if (this.done) this.fail('Trailing backslash')
    const code = this.s[this.i++]
    if (!inClass && (code === 'b' || code === 'B')) return this.node('Anchor', start, {kind:'\\' + code})
    if ('dDsSwW'.includes(code)) return this.node('Escape', start, {kind:code})
    if (this.u && (code === 'p' || code === 'P') && this.take('{')) {
      return this.node('Property', start, {name:this.readTo('}'), negated:code === 'P'})
    }
    if (inClass && this.v && code === 'q' && this.take('{')) {
      const begin = this.i
      while (!this.done && this.ch !== '}') {
        if (this.ch === '\\') this.i++
        this.i++
      }
      const strings = this.s.slice(begin, this.i)
      if (!this.take('}')) this.fail('Unclosed string set')
      return this.node('StringSet', start, {strings})
    }
    if (!inClass && code === 'k' && this.namedReferences && this.take('<')) {
      return this.node('Backreference', start, {name:decodedName(this.readTo('>')), index:null})
    }
    if (!inClass && /[1-9]/.test(code)) {
      while (/\d/.test(this.ch || '')) this.i++
      const ref = this.node('Backreference', start, {index:Number(this.s.slice(start+1, this.i)), name:null})
      this.refs.push(ref)
      return ref
    }
    const special = {n:'\n', r:'\r', f:'\f', t:'\t', v:'\v', b:'\b', '0':'\0'}
    let value = special[code] ?? code
    if (this.u && code === 'u' && this.take('{')) {
      const digits = this.readTo('}')
      if (!hex.test(digits) || parseInt(digits,16) > 0x10ffff) this.fail('Bad code point')
      value = String.fromCodePoint(parseInt(digits,16))
    } else if (code === 'x' || code === 'u') {
      const n = code === 'x' ? 2 : 4, digits = this.s.slice(this.i, this.i + n)
      if (digits.length === n && hex.test(digits)) {
        this.i += n
        value = String.fromCharCode(parseInt(digits,16))
        if (this.u && /[\ud800-\udbff]/.test(value) && /^\\u[dD][c-fC-F][\da-fA-F]{2}/.test(this.s.slice(this.i))) {
          value += String.fromCharCode(parseInt(this.s.slice(this.i + 2, this.i + 6),16))
          this.i += 6
        }
      }
    } else if (code === 'c' && /[a-z]/i.test(this.ch || '')) {
      value = String.fromCharCode(this.s.charCodeAt(this.i++) % 32)
    }
    return this.node('Literal', start, {value})
  }
}

export function parseRegex(source, flags = '') {
  if (typeof source !== 'string' || typeof flags !== 'string') throw new TypeError('Expected pattern and flag strings')
  if (source.length > 4096) throw new RangeError('Pattern exceeds 4,096 UTF-16 units')
  const seen = new Set()
  for (const f of flags) {
    if (!flagNames[f] || seen.has(f)) throw new SyntaxError('Invalid or repeated flag ' + f)
    seen.add(f)
  }
  if (seen.has('u') && seen.has('v')) throw new SyntaxError('Use either u or v')
  const p = new Parser(source, flags)
  const body = p.disjunction()
  if (!p.done) p.fail('Unexpected closing parenthesis')
  // Delegate early-error details (Unicode properties, capture names, set algebra)
  // to the host grammar. No subject is matched in the parser or guard.
  new RegExp(source, flags)
  for (const ref of p.refs) {
    if (ref.index > p.count) { ref.type = 'LegacyEscape'; delete ref.index; delete ref.name }
  }
  return p.node('Pattern', 0, {source, flags, captures:p.count, body})
}

export function splitPattern(value) {
  if (value.startsWith('/')) {
    const end = value.lastIndexOf('/')
    if (end > 0 && /^[a-z]*$/i.test(value.slice(end + 1))) {
      return {pattern:value.slice(1, end), flags:value.slice(end + 1)}
    }
  }
  return {pattern:value, flags:''}
}
