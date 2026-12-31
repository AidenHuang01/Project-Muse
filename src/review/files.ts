import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { check, type Score } from '../score'
import { pitchFrames } from '../transcribe'
import { checkRecording, review, type NoteFile, type ReviewOptions } from './index'

export async function reviewFile(path: string, score?: Score, options?: ReviewOptions) {
  const data: NoteFile = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  checkRecording(data)
  const source = join(dirname(path), 'guitar.wav')
  if (!score || !existsSync(source)) return review(data, score, options)
  const wav = readFileSync(source)
  check(
    wav.length > 44 &&
      wav.toString('ascii', 0, 4) === 'RIFF' &&
      wav.toString('ascii', 8, 16) === 'WAVEfmt ' &&
      wav.readUInt16LE(20) === 1 &&
      wav.readUInt16LE(22) === 1 &&
      wav.readUInt16LE(34) === 16 &&
      wav.toString('ascii', 36, 40) === 'data' &&
      wav.readUInt32LE(24) === data.sampleRate &&
      data.sampleRate >= 8000 &&
      data.sampleRate <= 192000 &&
      Math.round(((wav.length - 44) * 500) / data.sampleRate) === data.durationMs,
    'WAV 与音符记录不匹配',
  )
  const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2)
  return review(data, score, options, await pitchFrames(samples, data.sampleRate))
}
