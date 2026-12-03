import { ipcMain, type WebContents } from 'electron'
import {
  AudioDropChannels,
  type AudioDropCommitAdmission,
  type AudioDropCommitReply,
} from '../../../shared/AudioDropTypes'
import { requireSessionPrecondition } from '../../ipc/ipcResult'

export function createAudioDropCommitAdmission() {
  const pending = new Map<
    string,
    {
      sender: WebContents
      finish: (value: AudioDropCommitReply | null) => void
    }
  >()
  ipcMain.on(AudioDropChannels.CommitReply, (event, id: unknown, input: unknown) => {
    if (typeof id !== 'string' || event.senderFrame !== event.sender.mainFrame) return
    const request = pending.get(id)
    if (!request || request.sender !== event.sender) return
    try {
      const session = requireSessionPrecondition(input)
      const { draft } = input as Partial<AudioDropCommitReply>
      request.finish(draft ? { ...session, draft, jobId: id } : null)
    } catch {
      request.finish(null)
    }
  })
  return (
    sender: WebContents,
    request: AudioDropCommitAdmission,
    signal: AbortSignal,
  ): Promise<AudioDropCommitReply | null> =>
    new Promise((resolve) => {
      if (signal.aborted || sender.isDestroyed() || pending.has(request.jobId)) {
        resolve(null)
        return
      }
      const cancel = () => finish(null)
      const finish = (reply: AudioDropCommitReply | null) => {
        pending.delete(request.jobId)
        signal.removeEventListener('abort', cancel)
        sender.removeListener('destroyed', cancel)
        clearTimeout(timer)
        resolve(reply)
      }
      const timer = setTimeout(cancel, 2000)
      pending.set(request.jobId, { sender, finish })
      signal.addEventListener('abort', cancel, { once: true })
      sender.once('destroyed', cancel)
      try {
        sender.send(AudioDropChannels.CommitRequest, request)
      } catch {
        cancel()
      }
    })
}
