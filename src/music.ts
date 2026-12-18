const melody = [
  523.25, 0, 659.25, 783.99, 587.33, 0, 523.25, 392,
  440, 0, 523.25, 659.25, 783.99, 659.25, 587.33, 392,
]
const bassNotes = [130.81, 98, 110, 87.31]
const stepLength = 60 / 96 / 4

export class BackgroundMusic {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private timer: number | null = null
  private step = 0
  private starting: Promise<void> | null = null
  private generation = 0

  async prepare(): Promise<void> {
    if (!this.context) {
      this.context = new AudioContext()
      this.master = this.context.createGain()
      this.master.gain.value = 0.16
      this.master.connect(this.context.destination)
    }

    if (this.context.state === 'suspended') {
      await this.context.resume()
    }
  }

  async start(): Promise<void> {
    if (this.timer !== null && this.context?.state === 'running') return
    if (this.starting) return this.starting
    const request = ++this.generation
    const starting = this.startPlayback(request)
    this.starting = starting
    try {
      await starting
    } finally {
      if (this.starting === starting) this.starting = null
    }
  }

  private async startPlayback(request: number): Promise<void> {
    await this.prepare()
    if (request !== this.generation) return
    if (this.timer !== null) window.clearInterval(this.timer)
    this.step = 0
    this.playStep()
    this.timer = window.setInterval(() => this.playStep(), stepLength * 1000)
  }

  async stop(): Promise<void> {
    this.generation += 1
    this.starting = null
    if (this.timer !== null) {
      window.clearInterval(this.timer)
      this.timer = null
    }
  }

  async destroy(): Promise<void> {
    await this.stop()
    if (this.context && this.context.state !== 'closed') {
      await this.context.close()
    }
    this.context = null
    this.master = null
  }

  private playStep(): void {
    if (!this.context || !this.master) return
    const step = this.step % 16
    const at = this.context.currentTime + 0.025
    const note = melody[step]

    if (note > 0) this.playTone(note, at, 0.2, 0.075, 'triangle')
    if (step % 4 === 0) this.playTone(bassNotes[step / 4], at, 0.32, 0.1, 'sine')
    if (step % 8 === 0) this.playKick(at)
    if (step % 8 === 4) this.playNoise(at, 0.11, 0.035, 1800)
    if (step % 2 === 0) this.playNoise(at, 0.045, 0.012, 6500)

    this.step += 1
  }

  private playTone(
    frequency: number,
    at: number,
    duration: number,
    volume: number,
    type: OscillatorType,
  ): void {
    if (!this.context || !this.master) return
    const oscillator = this.context.createOscillator()
    const envelope = this.context.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, at)
    envelope.gain.setValueAtTime(0.0001, at)
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.012)
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    oscillator.connect(envelope)
    envelope.connect(this.master)
    oscillator.start(at)
    oscillator.stop(at + duration + 0.01)
  }

  private playKick(at: number): void {
    if (!this.context || !this.master) return
    const oscillator = this.context.createOscillator()
    const envelope = this.context.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(115, at)
    oscillator.frequency.exponentialRampToValueAtTime(48, at + 0.12)
    envelope.gain.setValueAtTime(0.08, at)
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + 0.14)
    oscillator.connect(envelope)
    envelope.connect(this.master)
    oscillator.start(at)
    oscillator.stop(at + 0.15)
  }

  private playNoise(at: number, duration: number, volume: number, cutoff: number): void {
    if (!this.context || !this.master) return
    const frameCount = Math.ceil(this.context.sampleRate * duration)
    const buffer = this.context.createBuffer(1, frameCount, this.context.sampleRate)
    const channel = buffer.getChannelData(0)
    for (let index = 0; index < frameCount; index += 1) {
      channel[index] = Math.random() * 2 - 1
    }

    const source = this.context.createBufferSource()
    const filter = this.context.createBiquadFilter()
    const envelope = this.context.createGain()
    source.buffer = buffer
    filter.type = 'highpass'
    filter.frequency.value = cutoff
    envelope.gain.setValueAtTime(volume, at)
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    source.connect(filter)
    filter.connect(envelope)
    envelope.connect(this.master)
    source.start(at)
    source.stop(at + duration)
  }
}
