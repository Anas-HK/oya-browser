/** The outcome and handoff controls for the selected showcase run. */
import RunStatusView from '../playbooks/run-status';
import type { useTaskRun } from './use-task-run';

/** Show the accepted run's actual status, human handoff, and returned text. */
export default function RunResult({ job }: { /** The run for this project. */ job: ReturnType<typeof useTaskRun> }) {
  return (
    <section className="showcase-result grid min-w-0 gap-3 wrap-anywhere">
      <h4 id="showcase-result" tabIndex={-1}>
        Result
      </h4>
      {job.run ? (
        <>
          <p className="font-mono text-xs">Run {job.run.id}</p>
          {job.lost ? (
            <p role="status">
              The server no longer has this run’s outcome. Check your browser before running the task again.
            </p>
          ) : (
            <RunStatusView run={job.run} reply={job.reply} />
          )}
        </>
      ) : job.busy ? (
        <p role="status">Starting the task…</p>
      ) : null}
      {job.error && <p role="alert">{job.error}</p>}
    </section>
  );
}
