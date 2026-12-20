import { amp, audible, bands, decibels, initialChannels, round, type Channel } from '../desk'
import { demoStems, LENGTH } from './demo'
import { type Input, type Snapshot } from './analysis'

type Tap = { node: AnalyserNode; data: Float32Array<ArrayBuffer> }
function tap(context: AudioContext): Tap {
  const node = context.createAnalyser()
  node.fftSize = 2048
  return { node, data: new Float32Array(node.fftSize) }
}
function peak(tap: Tap) {
  tap.node.getFloatTimeDomainData(tap.data)
  let m = 0
  for (const n of tap.data) m = Math.max(m, Math.abs(n))
  return decibels(m)
}
type Voice = {
  filters: BiquadFilterNode[]
  gain: GainNode
  pan: StereoPannerNode
  meter: Tap
  source?: AudioBufferSourceNode
}
type Graph = {
  ctx: AudioContext
  voices: Voice[]
  output: DynamicsCompressorNode
  volume: GainNode
  stereo: Tap[]
}
export const CLIP_SECONDS = 4
export class Engine {
  private graph?: Graph
  private board = initialChannels()
  private outputDb = -16
  private buffers = new Map<number, AudioBuffer>()
  private baseTime = 0
  private offset = 0
  private worklet?: Promise<void>
  private useDemo = true
  playing = false
  duration = LENGTH
  private init() {
    if (this.graph) return this.graph
    const ctx = new AudioContext()
    const output = ctx.createDynamicsCompressor()
    output.threshold.value = -5
    output.ratio.value = 16
    output.attack.value = 0.003
    output.knee.value = 2
    output.release.value = 0.15
    const volume = ctx.createGain()
    volume.gain.value = amp(this.outputDb)
    output.connect(volume).connect(ctx.destination)
    const splitter = ctx.createChannelSplitter(2)
    output.connect(splitter)
    const stereo = [tap(ctx), tap(ctx)]
    stereo.forEach(({ node }, i) => splitter.connect(node, i))
    const voices = this.board.map((ch) => {
      const gain = ctx.createGain(),
        pan = ctx.createStereoPanner(),
        meter = tap(ctx)
      const filters = bands.map(({ type, hz, key }) => {
        const filter = ctx.createBiquadFilter()
        filter.type = type
        filter.frequency.value = hz
        filter.Q.value = 1
        filter.gain.value = ch.bypass ? 0 : ch[key]
        return filter
      })
      for (let i = 1; i < filters.length; i++) filters[i - 1].connect(filters[i])
      filters.at(-1)!.connect(gain).connect(pan).connect(meter.node).connect(output)
      pan.pan.value = ch.pan / 100
      gain.gain.value = audible(
        ch,
        this.board.some((c) => c.solo),
      )
        ? amp(ch.level)
        : 0
      return { gain, pan, meter, filters }
    })
    this.graph = { ctx, voices, output, volume, stereo }
    return this.graph
  }
  private async resume() {
    const graph = this.init()
    await graph.ctx.resume()
    if (graph.ctx.state !== 'running') throw new Error('Enable audio playback in this browser.')
    return graph
  }
  private prepareDemo() {
    if (!this.useDemo) return
    const { ctx } = this.init()
    const { rate, tracks } = demoStems()
    tracks.forEach((data, i) => {
      const buf = ctx.createBuffer(1, data.length, rate)
      buf.copyToChannel(data, 0)
      this.buffers.set(i + 1, buf)
    })
    this.useDemo = false
  }
  update(board: Channel[], db: number) {
    this.board = board
    this.outputDb = db
    if (!this.graph) return
    const { ctx, voices, volume } = this.graph
    const set = (param: AudioParam, v: number) => param.setTargetAtTime(v, ctx.currentTime, 0.014)
    const solo = board.some((c) => c.solo)
    board.forEach((ch, i) => {
      const v = voices[i]
      set(v.gain.gain, audible(ch, solo) ? amp(ch.level) : 0)
      set(v.pan.pan, ch.pan / 100)
      bands.forEach(({ key }, k) => set(v.filters[k].gain, ch.bypass ? 0 : ch[key]))
    })
    set(volume.gain, amp(db))
  }
  current() {
    if (!this.playing || !this.graph) return this.offset
    return (this.offset + Math.max(0, this.graph.ctx.currentTime - this.baseTime)) % this.duration
  }
  private begin() {
    const { ctx, voices } = this.init()
    this.baseTime = ctx.currentTime + 0.03
    for (const [id, buf] of this.buffers) {
      const v = voices[id - 1],
        source = ctx.createBufferSource()
      source.buffer = buf
      source.loop = true
      source.connect(v.filters[0])
      source.start(this.baseTime, this.offset % buf.duration)
      v.source = source
    }
    this.playing = true
  }
  async play() {
    const ready = this.resume()
    this.prepareDemo()
    await ready
    if (!this.playing) this.begin()
  }
  pause() {
    this.offset = this.current()
    this.playing = false
    this.graph?.voices.forEach((v) => {
      if (v.source) {
        v.source.stop()
        v.source.disconnect()
        v.source = undefined
      }
    })
  }
  seek(t: number) {
    const resume = this.playing
    this.pause()
    this.offset = Math.max(0, Math.min(this.duration - 0.01, t))
    if (resume) this.begin()
  }
  reset() {
    this.pause()
    this.offset = 0
    this.useDemo = true
    this.buffers.clear()
    this.duration = LENGTH
  }
  // Decode every file first. No partial replacement on an unsupported codec.
  async load(files: File[], replace?: number) {
    if (
      files.length < 1 ||
      files.length > this.board.length ||
      files.some((f) => f.size > 80 * 1024 * 1024)
    )
      throw new Error('Choose 1–24 audio files up to 80 MB each.')
    const { ctx } = this.init()
    const decoded: AudioBuffer[] = []
    let bytes = 0
    for (const file of files) {
      const buf = await ctx.decodeAudioData(await file.arrayBuffer())
      bytes += buf.length * buf.numberOfChannels * 4
      if (buf.duration < 0.5 || bytes > 512 * 1024 * 1024)
        throw new Error('Use clips over 0.5 s with less than 512 MB of decoded audio.')
      decoded.push(buf)
    }
    if (replace !== undefined) this.prepareDemo()
    this.pause()
    this.offset = 0
    this.useDemo = false
    if (replace === undefined) this.buffers.clear()
    decoded.forEach((b, i) => this.buffers.set(replace ?? i + 1, b))
    this.duration = Math.max(...Array.from(this.buffers.values(), (b) => b.duration))
  }
  meters() {
    if (!this.playing || !this.graph) return Array(this.board.length + 2).fill(-96) as number[]
    return [...this.graph.voices.map((v) => peak(v.meter)), ...this.graph.stereo.map(peak)]
  }
  get spectrum() {
    return this.graph?.stereo[0].node
  }
  async capture(input: Input, id: number, signal: AbortSignal, device?: string): Promise<Snapshot> {
    const { ctx, output, voices } = await this.resume()
    signal.throwIfAborted()
    const inline = document.getElementById('standalone-capture')
    if (!ctx.audioWorklet)
      throw new Error(
        'Listening needs a secure audio context. Open the loopback app in a current desktop browser.',
      )
    if (!this.worklet) {
      const source = inline
        ? URL.createObjectURL(new Blob([inline.textContent || ''], { type: 'text/javascript' }))
        : '/capture.js'
      this.worklet = ctx.audioWorklet
        .addModule(source)
        .catch((error) => {
          this.worklet = undefined
          throw error
        })
        .finally(() => {
          if (inline) URL.revokeObjectURL(source)
        })
    }
    await this.worklet
    signal.throwIfAborted()
    let stream: MediaStream | undefined
    let node: AudioNode | undefined
    let recorder: AudioWorkletNode | undefined
    try {
      if (input === 'mic') {
        if (!navigator.mediaDevices?.getUserMedia)
          throw new Error('Microphone input requires localhost or HTTPS.')
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: device ? { exact: device } : undefined,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        })
        signal.throwIfAborted()
        node = ctx.createMediaStreamSource(stream)
      } else {
        if (!this.playing) throw new Error('Start playback first.')
        node = input === 'channel' ? voices[id - 1].meter.node : output
      }
      const frames = Math.floor(ctx.sampleRate * CLIP_SECONDS)
      const tapNode = new AudioWorkletNode(ctx, 'sample-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { frames },
      })
      recorder = tapNode
      const energy = voices.map(() => 0)
      let count = 0
      const data = await new Promise<Float32Array>((resolve, reject) => {
        const interval = window.setInterval(() => {
          count++
          voices.forEach(({ meter }, i) => {
            meter.node.getFloatTimeDomainData(meter.data)
            let acc = 0
            for (const x of meter.data) acc += x * x
            energy[i] += acc / meter.data.length
          })
        }, 80)
        const stop = () => {
          clearTimeout(timer)
          clearInterval(interval)
          signal.removeEventListener('abort', abort)
          tapNode.port.onmessage = null
        }
        const abort = () => {
          stop()
          reject(new DOMException('Stopped', 'AbortError'))
        }
        const timer = window.setTimeout(
          () => {
            stop()
            reject(new Error('No capture received. Check input permissions and browser audio.'))
          },
          (CLIP_SECONDS + 3) * 1000,
        )
        signal.addEventListener('abort', abort, { once: true })
        tapNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
          stop()
          resolve(event.data)
        }
        node!.connect(tapNode).connect(ctx.destination)
      })
      const levels = Object.fromEntries(
        energy.map((sum, i) => [i + 1, round(decibels(Math.sqrt(sum / Math.max(1, count))))]),
      )
      return { samples: data, sampleRate: ctx.sampleRate, levels }
    } finally {
      if (recorder) {
        node?.disconnect(recorder)
        recorder.disconnect()
        recorder.port.close()
      }
      stream?.getTracks().forEach((track) => track.stop())
    }
  }
  dispose() {
    this.pause()
    void this.graph?.ctx.close()
  }
}
