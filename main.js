import {locations} from './lib/locations.js'
import {prepare, matchLineSteps} from './lib/evaluator.js'
import {splitPattern} from './lib/parser.js'
import {explain} from './lib/explain.js'
import {readSpecs, runSpecSteps} from './lib/specs.js'
import {workbenchHTML} from './lib/view.js'

const sample = {pattern:'(?<project>[A-Z]+)-(\\d+)', flags:'g', input:'Fix API-120 and DOC-7', replace:'$<project> #$2'}
const show = value => value === null ? 'unmatched' : JSON.stringify(value)
const countLabel = (n, noun) => n + ' ' + noun + (n === 1 ? '' : 's')
const span = range => '[' + range[0] + ', ' + range[1] + ')'

function* results(form, action, note) {
  const rows = [], targets = []
  let status = '', preview = null, width = 0
  function add(text, kind = '', range = null, size = 0, target = null) {
    if (rows.length >= 4096) return
    text = text.length > 1600 ? text.slice(0,1599).toWellFormed() + '…' : text
    width = Math.max(width, text.length)
    const bar = range && [Math.round(94 * range[0]/(size || 1)), Math.max(2, Math.round(94 * (range[1]-range[0])/(size || 1)))]
    rows.push({text, kind, bar, target:target ? targets.push(target)-1 : null})
  }
  function* display(result, input, prefix, locate = locations(input)) {
    const size = input.length
    function describe(range) {
      const at = locate(range)
      return span(range) + (at ? ' · chars ' + span(at.chars) + ' · bytes ' + span(at.bytes) : ' · split surrogate')
    }
    for (const m of result.matches) {
      if (rows.length >= 4096) return
      if (rows.length && rows.length % 64 === 0) yield
      const text = prefix + 'Match ' + describe(m.documentRange || m.range) + '  ' + show(m.text)
      if (m.selectable === false) add(text + ' · use u or v to select a complete character', 'match', m.range, size)
      else add(text, 'match', m.range, size, m.documentRange)
      for (const c of m.captures) {
        if (rows.length % 128 === 0) yield
        const offset = m.documentRange ? m.documentRange[0] - m.range[0] : 0
        const absolute = c.range?.map(x => offset+x)
        const location = absolute ? describe(absolute) : '—'
        const target = m.documentRange && absolute && locate(absolute) ? absolute : null
        add('  #' + c.index + (c.name ? ' ' + c.name : '') + '  ' + location + '  ' + show(c.text), 'group', c.range, size, target)
      }
    }
    if (result.truncated) add('Match limit reached. Preview omitted.', 'fail')
    if (result.preview !== null) add('Preview  ' + show(result.preview))
  }
  function blocked(guard) {
    for (const i of guard.issues) add(span(i.range) + '  ' + i.message, 'fail')
  }
  try {
    if (action === 'specs') {
      const specs = readSpecs(note(),true,{limit:65})
      if (!specs.length) throw new Error('Add a fenced regex block with a pattern and tests.')
      if (specs.length > 64 || specs.reduce((n,s) => n + s.tests.length,0) > 256) throw new Error('Run at most 64 fences and 256 assertions at once.')
      let passed = 0, failed = 0, rejected = 0
      for (const spec of specs) {
        if (spec.error) { rejected++; add(spec.error,'fail'); continue }
        add('Line ' + spec.line + '  /' + spec.pattern + '/' + spec.flags)
        try {
          if (specs.length > 8) yield
          const report = yield* runSpecSteps(spec,4096-rows.length)
          if (!report.guard.safe) { blocked(report.guard); rejected++; continue }
          passed += report.passed
          failed += report.failed
          for (const t of report.results) {
            add((t.pass ? 'PASS' : 'FAIL') + '  Expected ' + (t.expected ? 'match' : 'no match') + ' · ' + show(t.input), t.pass ? 'pass' : 'fail')
            yield* display(t,t.input,'')
          }
        } catch (e) { rejected++; add(e.message, 'fail') }
      }
      status = passed + ' passed · ' + failed + ' failed · ' + rejected + ' blocked or invalid fences'
    } else {
      const plan = prepare(form.pattern,form.flags)
      if (!plan.guard.safe) {
        status = 'Blocked before matching'
        blocked(plan.guard)
      } else if (action === 'lines') {
        const text = note()
        const excluded = []
        readSpecs(text,true,{excluded})
        const result = yield* matchLineSteps(plan, text, form.replace, excluded)
        status = countLabel(result.rows.length,'matching line') + ' · ' + result.skipped + ' over limit' + (result.rows.length ? ' · click a match to select it' : '')
        if (result.truncated) status += ' · results limited'
        const locate = locations(text)
        for (const row of result.rows) yield* display(row, row.input, 'L' + row.line + '  ', locate)
      } else if (action === 'test') {
        const result = plan.run(form.input, form.replace)
        preview = result.preview
        status = (result.truncated ? result.matches.length + '+ matches' : result.matches.length === 1 ? '1 match' : result.matches.length + ' matches') +
          ' · ' + countLabel(plan.ast.captures,'capture group') + ' · UTF-16 offsets / code points / UTF-8'
        yield* display(result, form.input, '')
      } else status = 'Pattern structure · ' + countLabel(plan.ast.captures,'capture group')
      if (action !== 'lines') {
        add('EXPLANATION')
        for (const line of explain(plan.ast, 'text').split('\n')) add(line)
      }
    }
  } catch (e) {
    status = 'Cannot run'
    add(e.message,'fail')
  }
  if (rows.length === 4096) status += ' · display limited to 4,096 rows'
  return {rows, width, targets, status, preview}
}

export function onLoad({doc, mardo}) {
  let scene = [], serial = 0, current = null, unloaded = false, cachedHint = null
  function containsCaret(range, caret) {
    return caret >= range[0] && (caret < range[1] || caret === doc.length && caret === range[1])
  }
  function close() { scene = []; current = null; cachedHint = null }
  function active(panel) {
    const info = mardo.editorInfo({editor:doc.id})
    return current === panel && info && info.focused !== false && info.window === panel.window
  }
  function note() {
    const info = mardo.editorInfo({editor:doc.id})
    if (!info) throw new Error('Editor closed.')
    if (info.capped || doc.length > 96000) {
      throw new Error('Note exceeds the 96,000 UTF-16 unit limit. Use Test & preview on a sample.')
    }
    return doc.readText({range:[0,doc.length]})
  }
  function publish(result, reset) {
    const info = mardo.editorInfo({editor:doc.id})
    if (!info || info.focused === false) return close()
    const {id,html,form} = current
    const {rows,width,status} = result
    scene = [{kind:'html', id, at:{window:info.window,place:'modal'}, html, data:{rows,width,status,form,reset}}]
  }
  function run(action, form) {
    const token = ++serial
    Object.assign(current,{form, token, work:results(form, action, note), version:doc.version})
    advance()
  }
  function advance() {
    const panel = current
    if (!active(panel) || panel.version !== doc.version) return close()
    const start = Date.now()
    let step
    do {
      step = panel.work.next()
      if (step.done) {
        panel.work = null
        panel.result = step.value
        return publish(step.value,true)
      }
    } while (Date.now()-start < 6)
    panel.alarm = 'scan-' + panel.token
    scene = [{kind:'alarm', id:panel.alarm, at:{scope:'session'}, time:Date.now()+1}]
  }
  function message(status) { publish({...current.result,status}, false) }
  // A paused edit only analyzes syntax. A user action is required to match.
  function hint() {
    if (current || unloaded) return
    scene = []
    cachedHint = null
    const info = mardo.editorInfo({editor:doc.id})
    if (!info || info.focused === false || info.capped || doc.length > 96000) return
    const caret = Math.min(...doc.selection())
    const spec = readSpecs(note(),true,{caret}).find(s => containsCaret(s.range,caret))
    if (!spec) return
    let text = spec.error
    if (!text) {
      try {
        const plan = prepare(spec.pattern,spec.flags)
        text = plan.guard.safe ? countLabel(plan.ast.captures,'group') + ' · ' + countLabel(spec.tests.length,'test')
          : 'Blocked · ' + plan.guard.issues[0].message
      } catch (e) { text = e.message }
    }
    const {window} = info
    scene = [{kind:'text',id:'regex-hint',at:{window,place:'bottom-right'},
      text:'Regex · ' + text.slice(0,140),click:{action:'open'}}]
    cachedHint = {range:spec.range, version:doc.version, item:scene[0]}
  }
  const on = {
    pause:hint,
    alarm({id}) { if (current?.work && id === current.alarm) advance() },
    // Cursor and scroll events must never reparse the note or run a pattern.
    change({edits}) {
      if (current || unloaded || !cachedHint) return
      const info = mardo.editorInfo({editor:doc.id})
      if (edits?.length || doc.version !== cachedHint.version || !info || info.capped ||
          info.focused === false || info.window !== cachedHint.item.at.window) {
        cachedHint = null
        scene = []
        return
      }
      const inside = containsCaret(cachedHint.range,Math.min(...doc.selection()))
      if (inside !== !!scene.length) scene = inside ? [cachedHint.item] : []
    },
    editorChanged({editor}) {
      if (current && !active(current)) close()
      else if (editor === doc.id) on.change({})
    },
    click({id,editor}) { if (id === 'regex-hint' && scene[0]?.id === id && !current) on.command({command:'open',editor}) },
    command({command, editor, window}) {
      if (unloaded || (editor && editor !== doc.id) || !['open','lines','specs'].includes(command)) return
      const info = mardo.editorInfo({editor:doc.id})
      if (!info || info.focused === false || window && info.window !== window) return close()
      cachedHint = null
      const id = 'regex-' + (++serial)
      current = {id,window:info.window,html:workbenchHTML(id)}
      let form = {...sample}
      try {
        const [start,end] = info.capped ? [0,0] : [...doc.selection()].sort((a,b)=>a-b)
        const capped = info.capped
        let selected = !capped && end > start && end-start <= 4096 ? doc.readText({range:[start,end]}) : ''
        if (start === 0 && selected.startsWith('\ufeff')) selected = selected.slice(1)
        if (selected && !selected.includes('\n') && command !== 'specs') {
          form = {...form,...splitPattern(selected), replace:'$&'}
        } else if (!capped && doc.length <= 96000) {
          const specs = readSpecs(note(),true,{caret:start})
          const spec = specs.find(s => containsCaret(s.range,start)) || specs[0]
          if (spec?.error && command === 'open') throw new Error(spec.error)
          if (spec && !spec.error) form = {pattern:spec.pattern, flags:spec.flags, input:spec.input ?? spec.tests[0]?.input ?? '', replace:spec.replace ?? '$&'}
        }
      } catch (e) {
        current.form = form
        current.result = {rows:[],targets:[],width:0}
        message(e.message)
        return
      }
      run(command === 'open' ? 'test' : command, form)
    },
    async message({id,data,editor,window}) {
      const s = current
      if (!s || id !== s.id || !data || (editor && editor !== doc.id) || (window && window !== s.window)) return
      if (!active(s)) return close()
      const {action, form} = data
      if (action === 'close') return close()
      if (s.work) return
      const token = ++serial
      const version = doc.version
      try {
        if (action === 'jump') {
          const target = s.result.targets[data.index]
          const info = mardo.editorInfo({editor:doc.id})
          if (!info || info.focused === false) return close()
          if (info.capped || doc.version !== s.version) return message('The note changed. Run Note lines again.')
          if (Array.isArray(target)) {
            doc.select({range:target, align:'center'})
            close()
          }
          return
        }
        if (!form || !Object.keys(sample).every(k => typeof form[k] === 'string')) return
        if (action === 'copy' || action === 'copyPreview') {
          const plan = prepare(form.pattern, form.flags)
          const text = action === 'copy' ? explain(plan.ast) : plan.run(form.input,form.replace).preview
          if (text === null) return message('Preview exceeds the match limit.')
          const ok = await mardo.clipboard({mode:'write', text})
          if (current !== s || token !== serial) return
          if (!active(s) || version !== doc.version) return close()
          message(ok ? 'Copied to clipboard' : 'Copy declined')
        } else if (['test','lines','specs','explain'].includes(action)) run(action,form)
      } catch (e) { if (token === serial && active(s) && version === doc.version) message(e.message) }
    },
    dismiss({id}) { if (current && (id === current.id || id === current.alarm)) close() }
  }
  return {
    on,
    onRender() { return scene },
    onUnload() { unloaded = true; close() }
  }
}
