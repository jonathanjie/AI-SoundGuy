// Silent, finite mono tap. No audio is written to the output.
class SampleCapture extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.samples = new Float32Array(options.processorOptions.frames)
    this.offset = 0
  }
  process(inputs) {
    const channels = inputs[0]
    if (!channels.length) return true
    for (let i = 0; i < channels[0].length && this.offset < this.samples.length; i++) {
      let mono = 0
      for (const channel of channels) mono += channel[i]
      this.samples[this.offset++] = mono / channels.length
    }
    if (this.offset < this.samples.length) return true
    this.port.postMessage(this.samples, [this.samples.buffer])
    return false
  }
}
registerProcessor('sample-capture', SampleCapture)
