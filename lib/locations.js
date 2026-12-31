// One pass over the original subject, including CRLF. An offset inside an
// astral scalar has no corresponding byte/code-point boundary.
export function locations(text) {
  const bytes = new Uint32Array(text.length+1), chars = new Uint32Array(text.length+1)
  let b = 0, n = 0
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)
    b += cp < 128 ? 1 : cp < 2048 ? 2 : cp <= 65535 ? 3 : 4
    if (cp > 65535) bytes[++i] = 0xffffffff
    bytes[++i] = b
    chars[i] = ++n
  }
  return ([a,z]) => bytes[a] === 0xffffffff || bytes[z] === 0xffffffff ? null :
    {bytes:[bytes[a],bytes[z]], chars:[chars[a],chars[z]]}
}
