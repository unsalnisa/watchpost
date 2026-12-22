export interface Frame {
  name: string
  location: string
  own: boolean
}

const libraryPath = /\/usr\/local\/go\/|\/go\/pkg\/mod\/|\/libexec\/src\/|\/vendor\//

export function parseStack(stack: string): Frame[] {
  const lines = stack.split('\n')
  const frames: Frame[] = []
  for (let i = 1; i < lines.length; i++) {
    const match = /^\t(\S+:\d+)(?: \+0x[0-9a-f]+)?$/.exec(lines[i]!)
    const call = lines[i - 1]!
    if (!match || !call || call.startsWith('\t')) continue
    frames.push({
      name: call.replace(/\((?:0x|\{|\)|\.\.\.).*$/, ''),
      location: match[1]!,
      own: !libraryPath.test(match[1]!),
    })
  }
  return frames
}
