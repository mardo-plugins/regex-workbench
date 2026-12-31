// Only a generated item ID enters this template. Results and form values travel
// as scene data and are written to fixed text nodes, never interpreted as HTML.
export function workbenchHTML(id) {
  return `<style>
.rwb{box-sizing:border-box;width:min(92vw,1000px);padding:18px;background:var(--mardo-background);color:var(--mardo-text);font:14px var(--mardo-font)}
.rwb *{box-sizing:border-box}.rwb header,.rwb nav,.rwb .pair{display:flex;gap:9px;align-items:center;margin:0 0 12px}
.rwb header strong{font-size:18px;margin-right:auto}.rwb label{display:block;flex:1;color:var(--mardo-muted);font-size:12px}
.rwb input:not([type=checkbox]),.rwb textarea,.rwb button{color:inherit;background:var(--mardo-panel);border:1px solid var(--mardo-border);border-radius:7px;padding:7px}
.rwb input:not([type=checkbox]),.rwb textarea{display:block;margin-top:4px;width:100%;color:var(--mardo-text);font:14px var(--mardo-mono)}
.rwb textarea{resize:vertical;height:72px}.rwb button{cursor:pointer;padding:7px 12px}
.rwb button:hover,.rwb .run{color:var(--mardo-accent);border-color:currentColor}
.rwb label.flags{flex:0 0 108px}.rwb nav{flex-wrap:wrap}.rwb .status{font-weight:600;margin:10px 0;overflow-wrap:anywhere}
.rwb .viewport{overflow:auto;position:relative;height:min(38vh,370px);background:var(--mardo-panel);border-radius:9px;user-select:text}
.rwb .canvas{position:relative;min-width:100%}.rwb .slot{position:absolute;left:0;top:0;white-space:pre;font:13px/27px var(--mardo-mono);height:27px;padding:0 12px;width:100%;contain:layout style paint;will-change:transform}
.rwb .slot.group{color:var(--mardo-info)}.rwb .slot.fail{color:var(--mardo-error)}.rwb .slot.pass,.rwb .slot.match{color:var(--mardo-success)}
.rwb .slot.link{cursor:pointer;text-decoration:underline}.rwb .slot i{display:inline-block;vertical-align:middle;height:8px;background:currentColor;border-radius:3px}
.rwb .slot span{display:inline-block;width:96px;margin-right:10px}.rwb .slot span:empty{display:none}
</style>
<div class="rwb">
<header><strong>Regex Workbench</strong><button name="copy">Copy Markdown</button><button name="close">Close</button></header>
<div class="pair"><label>Pattern<input spellcheck="false" name="pattern" maxlength="4096"/></label><label class="flags">Flags<input name="flags" maxlength="8"/></label></div>
<div class="pair"><label>Test text<textarea spellcheck="false" name="input" maxlength="32768"></textarea></label>
<label>Replacement<input name="replace" maxlength="1024" placeholder="$1, $&amp; or $&lt;name&gt;"/></label></div>
<nav><button class="run" name="test">Test &amp; preview</button><button name="lines">Note lines</button><button name="specs">Run fences</button><button name="explain">Explain</button><button name="copyPreview">Copy preview</button></nav>
<div class="status" role="status"></div><div class="viewport" tabindex="0"><div class="canvas"></div></div></div>
<script type="module">
//<![CDATA[
{
 const id = "${id}"
 const item = document.querySelector('mardo-item[item="'+id+'"]')
 const root = item.querySelector('.rwb')
 const field = name => root.querySelector('[name="'+name+'"]')
 const viewport = root.querySelector('.viewport'), canvas = root.querySelector('.canvas')
 const status = document.createTextNode('')
 root.querySelector('.status').append(status)
 const height = 27, size = 24
 const slots = Array.from({length:size}, () => {
   const row = document.createElement('div'), bar = document.createElement('i')
   const track = document.createElement('span'), label = document.createTextNode('')
   track.append(bar)
   row.append(track,label)
   canvas.append(row)
   row.addEventListener('click', () => { if (row.target != null) mardo.send({id,data:{action:'jump',index:row.target}}) })
   return {row,bar,track,label}
 })
 let data, dirty = 0, initial = true
 function schedule(bits) {
   if (!dirty) requestAnimationFrame(frame)
   dirty |= bits
 }
 function frame() {
   const changed = dirty & 2, reset = changed && data && data.reset
   const scroll = reset ? 0 : viewport.scrollTop
   const width = viewport.clientWidth
   dirty = 0
   if (!data) return
   if (initial) {
     for (const name of ['pattern','flags','input','replace']) field(name).value = data.form[name]
     initial = false
   }
   if (changed) {
     status.nodeValue = data.status
     if (reset) viewport.scrollTop = 0
   }
   if (dirty || changed || canvas.lastWidth !== width) {
     canvas.lastWidth = width
     canvas.style.height = data.rows.length*height+'px'
     canvas.style.width = Math.max(width, data.width*9+160)+'px'
   }
   const from = Math.max(0,Math.floor(scroll/height)-2)
   for (let i=from;i<from+size;i++) {
     const cell = slots[i%size], line = data.rows[i]
     if (!changed && cell.index === i) continue
     cell.index = i
     cell.row.hidden = !line
     if (!line) continue
     cell.row.style.transform = 'translate3d(0,'+(i*height)+'px,0)'
     cell.row.className = 'slot '+line.kind+(line.target != null ? ' link' : '')
     cell.row.target = line.target
     cell.label.nodeValue = line.text
     cell.track.style.display = line.bar ? 'inline-block' : 'none'
     if (line.bar) {
       cell.bar.style.marginLeft = line.bar[0]+'px'
       cell.bar.style.width = line.bar[1]+'px'
     }
   }
 }
 function update() { data = item.data; schedule(2) }
 function send(action) {
   const form = {}
   for (const name of ['pattern','flags','input','replace']) form[name] = field(name).value
   mardo.send({id,data:{action,form}})
 }
 root.addEventListener('click', ev => { if (ev.target.tagName === 'BUTTON') send(ev.target.name) })
 root.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); send('test') } })
 viewport.addEventListener('scroll', () => schedule(1), {passive:true})
 new ResizeObserver(() => schedule(1)).observe(viewport)
 item.addEventListener('mardodata', update)
 update()
}
//]]>
</script>`
}
