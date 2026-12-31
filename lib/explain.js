import {flagNames} from './parser.js'

const groups = {
  noncapture:'Group without capturing',
  lookahead:'Require the following text, without consuming it',
  negativeLookahead:'Forbid the following text, without consuming it',
  lookbehind:'Require this text immediately before the position',
  negativeLookbehind:'Forbid this text immediately before the position'
}
const shortcuts = {
  d:'A digit from 0 to 9', D:'A non-digit', w:'A word character (letter, digit or underscore)',
  W:'A non-word character', s:'Whitespace', S:'A non-whitespace character'
}
const quoted = v => JSON.stringify(v)
export function escapeHTML(text) {
  const entities = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}
  return text.replace(/[&<>"']/g, c => entities[c])
}
function markdown(text) {
  return escapeHTML(text).replace(/([\\`*_[\]{}()#+!|~])/g, '\\$1')
}
function quantity(n) {
  if (n.max === null) return n.min === 0 ? 'zero or more times' : n.min === 1 ? 'one or more times' : 'at least ' + n.min + ' times'
  if (n.min === n.max) return 'exactly ' + n.min + (n.min === 1 ? ' time' : ' times')
  return n.min === 0 && n.max === 1 ? 'zero or one time' : n.min + ' to ' + n.max + ' times'
}

export function explanationTree(ast) {
  function tree(label, children = []) { return {label, children} }
  function describe(n) {
    switch (n.type) {
      case 'Pattern':
        return tree(n.flags ? 'Flags · ' + Array.from(n.flags, f => f + ' — ' + flagNames[f]).join(', ') : 'Match with default flags', [describe(n.body)])
      case 'Sequence': {
        const children = []
        let run = ''
        function flush() { if (run) children.push(tree('Match ' + quoted(run))); run = '' }
        for (const term of n.terms) {
          if (term.type === 'Literal' && term.raw === term.value) run += term.value
          else { flush(); children.push(describe(term)) }
        }
        flush()
        if (!children.length) return tree('Match the empty string')
        return children.length === 1 ? children[0] : tree('In order', children)
      }
      case 'Alternation': return tree('Choose the first matching alternative', n.alternatives.map(describe))
      case 'Group': {
        const label = n.kind === 'capture' ? 'Capture #' + n.index + (n.name ? ' named ' + quoted(n.name) : '') : groups[n.kind]
        return tree(label + (n.modifiers ? ' (flags ' + n.modifiers + ')' : ''), [describe(n.body)])
      }
      case 'Quantifier': return tree('Repeat ' + quantity(n) + (n.min === n.max ? '' : n.greedy ? ' (greedy)' : ' (lazy)'), [describe(n.body)])
      case 'Anchor':
        return tree(({'^':'Start of ' + (ast.flags.includes('m') ? 'a line' : 'input'),
          '$':'End of ' + (ast.flags.includes('m') ? 'a line' : 'input'),
          '\\b':'A word boundary', '\\B':'A position away from a word boundary'})[n.kind])
      case 'CharacterClass':
        if (!n.elements.length) return tree(n.negated ? 'Any character' : 'An empty class that never matches')
        return tree(n.negated ? 'Exclude this character set' : 'Match a member of this set', n.elements.map(describe))
      case 'Literal': return tree('Match ' + quoted(n.value) + (n.raw !== n.value ? ' (' + n.raw + ')' : ''))
      case 'Escape': return tree(shortcuts[n.kind] + ' (' + n.raw + ')')
      case 'LegacyEscape': return tree('Legacy decimal or octal escape ' + n.raw)
      case 'Property': return tree((n.negated ? 'Exclude' : 'Match') + ' Unicode property ' + n.name)
      case 'Dot': return tree(ast.flags.includes('s') ? 'Any character, including a line break' : 'Any character except a line break')
      case 'Range': return tree(quoted(n.from.value) + ' through ' + quoted(n.to.value))
      case 'SetOperator': return tree(n.raw === '&&' ? 'Intersect with' : 'Subtract')
      case 'StringSet': return tree('One string from ' + quoted(n.strings))
      case 'Backreference': return tree('Repeat the text captured by ' + (n.name ? quoted(n.name) : '#' + n.index))
      default: throw new Error('Unknown node ' + n.type)
    }
  }
  return describe(ast)
}

export function explain(ast, format = 'markdown') {
  const root = explanationTree(ast)
  function html(node) {
    const sub = node.children.length ? '<ul>' + node.children.map(html).join('') + '</ul>' : ''
    return '<li>' + escapeHTML(node.label) + sub + '</li>'
  }
  if (format === 'html') return '<ul>' + html(root) + '</ul>'
  const lines = []
  function walk(node, depth) {
    const text = format === 'text' ? node.label : markdown(node.label)
    lines.push('  '.repeat(depth) + (format === 'text' ? '• ' : '- ') + text)
    for (const child of node.children) walk(child, depth+1)
  }
  walk(root, 0)
  return lines.join('\n')
}
