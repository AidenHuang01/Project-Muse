import { importer, Settings } from '@coderline/alphatab'
import { gp, load } from '../src/score'
export function fixture(
  tex = String.raw`\title "练习" \tempo 120 . :4 0.1 10.2 1.1 10.2 | (0.1 1.2 0.3) 12.2 0.1 10.2 | 1.2{h} 3.2 0.1 10.2`,
) {
  const i = new importer.AlphaTexImporter()
  i.initFromString(tex, new Settings())
  return load(gp(i.readScore()))
}
