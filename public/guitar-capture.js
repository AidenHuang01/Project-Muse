// AudioWorklet runs on the audio thread. Batch mono PCM frames without
// routing the guitar to the speakers or involving the rendering clock.
class GuitarCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Int16Array(4096)
    this.used = 0
    this.done = false
    this.port.onmessage = () => {
      this.done = true
      if (this.used) this.port.postMessage(this.block.slice(0, this.used))
      this.port.postMessage(null)
    }
  }
  process(inputs) {
    if (this.done) return false
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.block[this.used++] = Math.round(Math.max(-1, Math.min(1, channel[i])) * 32767)
      if (this.used === this.block.length) {
        this.port.postMessage(this.block, [this.block.buffer])
        this.block = new Int16Array(4096)
        this.used = 0
      }
    }
    return true
  }
}
registerProcessor('guitar-capture', GuitarCapture)
