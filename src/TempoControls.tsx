import { useState } from 'react'
import { Minus, Plus } from '@phosphor-icons/react'

export const displayTempo = (tempo: number, speed: number) => Math.round((tempo * speed) / 10) / 10
export const percentage = (speed: number) => Math.round(speed * 10) / 10 + '%'
export const tempoSpeed = (bpm: number, tempo: number) => Math.max(25, Math.min(200, (100 * bpm) / tempo))

export function TempoControls({
  tempo,
  speed,
  change,
}: {
  tempo: number
  speed: number
  change: (speed: number) => void
}) {
  const [input, edit] = useState<string>()
  const bpm = displayTempo(tempo, speed)
  const min = tempo / 4,
    max = tempo * 2
  const valid = input === undefined || (+input >= min && +input <= max)
  const choose = (value: number) => {
    edit(undefined)
    change(value)
  }
  return (
    <div className="tempo-controls">
      <div className="row">
        <button
          aria-label="降低 1 BPM"
          disabled={speed <= 25}
          onClick={() => choose(tempoSpeed(bpm - 1, tempo))}
        >
          <Minus />
        </button>
        <input
          aria-label="练习 BPM"
          type="number"
          min={min}
          max={max}
          step="any"
          value={input ?? bpm}
          aria-invalid={!valid}
          onChange={(e) => {
            edit(e.target.value)
            const n = e.target.valueAsNumber
            if (n >= min && n <= max) change(tempoSpeed(n, tempo))
          }}
          onBlur={() => edit(undefined)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              choose(tempoSpeed(bpm + (e.key === 'ArrowUp' ? 1 : -1), tempo))
            }
          }}
        />
        <b>BPM</b>
        <button
          aria-label="提高 1 BPM"
          disabled={speed >= 200}
          onClick={() => choose(tempoSpeed(bpm + 1, tempo))}
        >
          <Plus />
        </button>
        <span className="space" />
        <strong>{percentage(speed)}</strong>
      </div>
      <input
        aria-label="变速"
        type="range"
        min="25"
        max="200"
        value={Math.round(speed)}
        style={{ backgroundSize: (speed - 25) / 1.75 + '% 100%' }}
        onChange={(e) => choose(+e.target.value)}
      />
      <div className="row">
        {[25, 50, 75, 100, 150, 200].map((n) => (
          <button className={Math.abs(speed - n) < 0.001 ? 'active' : ''} key={n} onClick={() => choose(n)}>
            {n}%
          </button>
        ))}
      </div>
      {valid ? (
        <p>当前位置原速 {tempo} BPM，后续变速段按相同比例播放。</p>
      ) : (
        <p className="rec-error" role="alert">
          可输入 {min} 至 {max} BPM。
        </p>
      )}
    </div>
  )
}
