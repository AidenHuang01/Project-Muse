export type Fingering = { string: number; fret: number }

// A finger may cover multiple strings only if no open/lower string would be stopped.
// Order fingers by fret, then bass to treble within the fret.
export function grip(notes: Fingering[]) {
  const groups: number[][] = []
  const byString = notes.map((_, i) => i).sort((i, j) => notes[i].string - notes[j].string)
  let barre = 0
  for (const f of [...new Set(notes.map((n) => n.fret).filter((f) => f > 0))].sort((a, b) => a - b)) {
    let group: number[] | undefined
    for (const j of byString) {
      const n = notes[j]
      if (n.fret < f) group = undefined
      if (n.fret !== f) continue
      if (!group) {
        group = []
        groups.push(group)
      } else barre += n.string - notes[group.at(-1)!].string
      group.push(j)
    }
  }
  return { groups, barre }
}
// Find the ordered finger combination nearest to one finger per fret.
// Finger 0 is the thumb in alphaTab. Open strings require no finger.
export function assign(notes: Fingering[], groups: number[][], position: number) {
  const fingers = notes.map(() => null as number | null)
  if (groups.length > 4) return fingers
  let best = Infinity
  const path: number[] = []
  function visit(i: number, start: number, cost: number) {
    if (cost >= best) return
    if (i === groups.length) {
      best = cost
      groups.forEach((g, k) => g.forEach((j) => (fingers[j] = path[k])))
      return
    }
    const ideal = notes[groups[i][0]].fret - position + 1
    for (let f = start; f <= 5 - groups.length + i; f++) {
      path[i] = f
      visit(i + 1, f + 1, cost + (f - ideal) ** 2)
    }
  }
  visit(0, 1, 0)
  return fingers
}
