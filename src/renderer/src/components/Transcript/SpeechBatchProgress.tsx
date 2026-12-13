import type { SpeechProgress, TranscriptionProgress } from '@shared/publicMessages'
import { useSpeechBatchStore } from '../../stores/speechBatch.store'
import { useTranslation } from '../../i18n/useTranslation'
import { publicMessage } from '../../i18n/messages'
import { SpeechProgressStatus } from './SpeechProgressStatus'
import { TranscriptProgressDetails } from './TranscriptProgressDetails'
import { TaskFailure } from '../ui/TaskFeedback'
import { Icon } from '../ui/Icon'
import { Button } from '../ui/Button'

export function SpeechBatchProgress({
  isGenerating,
  status,
  textReady,
  needsTimingReview = false,
  onCancel,
  onOpenSettings,
  onOpenDiagnostics,
}: {
  isGenerating: boolean
  status: SpeechProgress | TranscriptionProgress | null
  textReady?: boolean
  needsTimingReview?: boolean
  onCancel?: () => void
  onOpenSettings?: () => void
  onOpenDiagnostics?: (diagnosticIds: string[]) => void
}) {
  const { t } = useTranslation()
  const progress = useSpeechBatchStore((state) => state.progress)
  const cancelled = useSpeechBatchStore((state) => state.cancelled)
  const summary = useSpeechBatchStore((state) => state.summary)
  const dismiss = useSpeechBatchStore((state) => state.dismissSummary)
  const failure = useSpeechBatchStore((state) => state.failure)
  const notice = failure && (
    <TaskFailure message={failure} onDismiss={dismiss} onDiagnostics={onOpenDiagnostics}>
      {onOpenSettings &&
        [
          'speech-alignment-model',
          'speech-models-missing',
          'whisper-model-missing',
          'speech-alignment-resources',
          'whisper-missing',
          'runtime-unavailable',
        ].includes(failure.reason) && (
          <Button size="sm" onClick={onOpenSettings}>
            {t('diagnostics.openResources')}
          </Button>
        )}
    </TaskFailure>
  )
  if (isGenerating)
    return (
      <>
        {notice}
        <SpeechProgressStatus
          key={progress?.audioSourceId}
          status={status}
          progress={progress}
          textReady={textReady}
          onCancel={onCancel}
        />
      </>
    )
  if (!summary && !cancelled) return notice
  const warning = !!summary?.failures.length
  const stopped = summary?.cancelled || cancelled
  return (
    <>
      {notice}
      <div className="transcript-progress transcript-progress-complete">
        <div className="transcript-progress-row">
          {(warning || !stopped) && (
            <Icon
              name={warning ? 'warning' : 'circleCheck'}
              style={{
                flexShrink: 0,
                color: warning ? 'var(--color-warning)' : 'var(--color-success)',
              }}
            />
          )}
          <span role={warning ? 'alert' : 'status'} className="transcript-progress-phase">
            <span>
              {t(
                stopped
                  ? 'transcript.batchStopped'
                  : summary?.failures.length
                    ? 'transcript.analysisFailed'
                    : 'transcript.analysisComplete',
              )}
            </span>
            {summary && summary.failures.length > 0 && (
              <span className="transcript-progress-meta">
                {' '}
                ·{' '}
                {t('transcript.processedSources', {
                  completed: summary.completedCount,
                  count: summary.sourceCount,
                })}
              </span>
            )}
          </span>
          <button
            className="transcript-status-action"
            aria-label={t('transcript.dismissAnalysis')}
            onClick={dismiss}
          >
            ×
          </button>
        </div>
        {summary && (
          <TranscriptProgressDetails
            label={summary.failures.length ? t('transcript.reviewFailure') : undefined}
          >
            <p>
              {t(summary.cancelled ? 'transcript.batchCancelled' : 'transcript.batchComplete', {
                count: summary.sourceCount,
                completed: summary.completedCount,
                reused: summary.reusedCount,
                failed: summary.failures.length,
              })}
            </p>
            {needsTimingReview && !summary.cancelled && !cancelled && !summary.failures.length && (
              <div className="transcript-review-notice" role="note">
                {t('transcript.needsReview')} · {t('transcript.reviewHint')}
              </div>
            )}
            {summary.failures.map((failure) => (
              <div key={`${failure.audioSourceId}:${failure.phase}`}>
                {failure.displayName}: {publicMessage(t, failure.error)}
                {failure.error.diagnosticId && (
                  <>
                    <small style={{ overflowWrap: 'anywhere' }}>
                      {' '}
                      {t('diagnostics.ids')}: {failure.error.diagnosticId}
                    </small>
                    <Button
                      size="sm"
                      onClick={() => onOpenDiagnostics?.([failure.error.diagnosticId!])}
                    >
                      {t('diagnostics.export')}
                    </Button>
                  </>
                )}
                {failure.error.reason === 'speech-alignment-model' && onOpenSettings && (
                  <Button size="sm" onClick={onOpenSettings}>
                    {t('diagnostics.openResources')}
                  </Button>
                )}
              </div>
            ))}
            {summary.failures.filter((failure) => failure.error.diagnosticId).length > 1 && (
              <Button
                size="sm"
                onClick={() =>
                  onOpenDiagnostics?.(
                    summary.failures.flatMap((failure) =>
                      failure.error.diagnosticId ? [failure.error.diagnosticId] : [],
                    ),
                  )
                }
              >
                {t('diagnostics.exportAll')}
              </Button>
            )}
          </TranscriptProgressDetails>
        )}
      </div>
    </>
  )
}
