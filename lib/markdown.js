// Keep the original UTF-16 offsets and physical line numbers for the editor.
// Only a closed YAML header at the very start counts as frontmatter.
export function markdownStart(source) {
  const offset = source.startsWith('\ufeff') ? 1 : 0
  if (/^\ufeff?---[ \t]*(?:\r\n?|\n)/.test(source)) {
    const end = /^(?:---|\.\.\.)[ \t]*(?:\r\n?|\n|$)/gm
    end.lastIndex = offset + 3
    if (end.exec(source)) {
      const prefix = source.slice(0, end.lastIndex)
      return {offset:end.lastIndex, line:1 + (prefix.match(/\r\n?|\n/g) || []).length}
    }
  }
  return {offset, line:1}
}

export function opening(row) {
  const match = /^( {0,3})(`{3,}|~{3,})/.exec(row)
  if (!match) return null
  const fence = match[2], info = row.slice(match[0].length)
  if (fence[0] === '`' && info.includes('`')) return null
  return {fence, indent:match[1].length, language:info.trim().split(/\s+/, 1)[0].toLowerCase()}
}

export function closes(row, fence) {
  const match = /^ {0,3}(`+|~+)[ \t]*$/.exec(row)
  return !!match && match[1].startsWith(fence)
}
