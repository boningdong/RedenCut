export interface PcmQueueMessage {
  type: 'pcm'
  generation: number
  channels: Float32Array[]
  gain: number
  final?: boolean
}

export function sendPcmChunk(
  port: Pick<MessagePort, 'postMessage'>,
  message: PcmQueueMessage,
): void {
  port.postMessage(
    message,
    message.channels.map((channel) => channel.buffer),
  )
}

export const WORKLET_CODE = /* javascript */ `
class RedenCutPlayerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.queue = []
    this.queuedFrames = 0
    this.acceptedFrames = 0
    this.maximumQueuedFrames = 0
    this.underruns = 0
    this.overflows = 0
    this.generation = 0
    this.playing = false
    this.started = false
    this.startId = 0
    this.ended = false
    this.maxFrames = options.processorOptions.maxFrames
    this.targetFrames = options.processorOptions.targetFrames
    this.refillFrames = options.processorOptions.refillFrames ?? this.targetFrames
    this.requestOutstanding = false
    this.refillPort = this.port
    this.port.onmessage = ({ data }) => {
      if (data.type === 'connect-refill') {
        this.generation = data.generation
        this.refillPort = data.port
        this.refillPort.onmessage = ({ data: message }) => this.receiveRefill(message)
      } else if (data.type === 'close-refill') {
        this.playing = false
        this.port.postMessage({
          type: 'retired',
          generation: this.generation,
          acceptedFrames: this.acceptedFrames,
          maximumQueuedFrames: this.maximumQueuedFrames,
          underruns: this.underruns,
          overflows: this.overflows,
        })
        this.queue = []
        this.queuedFrames = 0
        this.ended = true
        this.retired = true
        this.port.onmessage = null
        if (this.refillPort !== this.port) {
          this.refillPort.onmessage = null
          this.refillPort.close()
        }
      } else {
        this.receiveRefill(data)
      }
    }
  }
  receiveRefill(data) {
      if (data.type === 'pcm') {
        if (data.generation !== this.generation) return
        const frames = data.channels[0]?.length ?? 0
        if (this.queuedFrames + frames > this.maxFrames) {
          this.overflows++
          this.refillPort.postMessage({ type: 'overflow', generation: this.generation })
          return
        }
        this.queue.push({ channels: data.channels, gain: data.gain, offset: 0 })
        this.queuedFrames += frames
        this.maximumQueuedFrames = Math.max(this.maximumQueuedFrames, this.queuedFrames)
        this.acceptedFrames += frames
        if (data.final) this.ended = true
        this.requestOutstanding = false
        this.refillPort.postMessage({
          type: 'depth',
          generation: this.generation,
          queuedFrames: this.queuedFrames,
          acceptedFrames: this.acceptedFrames,
        })
      } else if (data.type === 'flush') {
        this.queue = []
        this.queuedFrames = 0
        this.acceptedFrames = 0
        this.generation = data.generation
        this.started = false
        this.ended = false
        this.requestOutstanding = false
      } else if (data.type === 'play') {
        this.startId = data.startId
        this.playing = true
        this.started = false
      } else if (data.type === 'pause') {
        this.playing = false
        this.refillPort.postMessage({
          type: 'depth',
          generation: this.generation,
          queuedFrames: this.queuedFrames,
          acceptedFrames: this.acceptedFrames,
        })
      } else if (data.type === 'end' && data.generation === this.generation) {
        this.ended = true
      }
  }

  process(_inputs, outputs) {
    if (this.retired) return false
    const output = outputs[0]
    const blockSize = output[0]?.length ?? 128
    let filled = 0
    if (this.playing) {
      while (filled < blockSize && this.queue.length > 0) {
        const chunk = this.queue[0]
        const count = Math.min(blockSize - filled, chunk.channels[0].length - chunk.offset)
        for (let channel = 0; channel < output.length; channel++) {
          const source = chunk.channels[Math.min(channel, chunk.channels.length - 1)]
          for (let index = 0; index < count; index++) {
            output[channel][filled + index] = source[chunk.offset + index] * chunk.gain
          }
        }
        chunk.offset += count
        filled += count
        this.queuedFrames -= count
        if (chunk.offset === chunk.channels[0].length) this.queue.shift()
      }
      if (filled > 0 && !this.started) {
        this.started = true
        this.port.postMessage({
          type: 'started', generation: this.generation, startId: this.startId,
          ...(typeof currentFrame === 'number' ? { contextFrame: currentFrame } : {}),
        })
      }
      if (filled < blockSize && !this.ended) {
        this.underruns++
        this.refillPort.postMessage({ type: 'underrun', generation: this.generation })
      }
    }
    for (let channel = 0; channel < output.length; channel++) output[channel].fill(0, filled)
    if (this.queuedFrames < this.refillFrames && !this.ended && !this.requestOutstanding) {
      this.requestOutstanding = true
      this.refillPort.postMessage({ type: 'need-data', generation: this.generation, queuedFrames: this.queuedFrames })
    }
    return true
  }
}
registerProcessor('redencut-player', RedenCutPlayerProcessor)
`
