// A tick: the guard's regular pass (issue #754). GitHub's schedule starts one, and so do the factory's wake-ups, as a
// `workflow_dispatch` of factory.yml with this payload. factory.yml names such a dispatched run TICK_RUN_NAME (its
// `run-name`), the only thing a run listing shows of its payload. A stopped tick is never re-run: the next one does
// the same work.
export const TICK_PAYLOAD = '{"tick":true}';
export const TICK_RUN_NAME = 'Factory tick';

// `run`: a workflow run as GitHub lists it.
export const isTickRun = (run) => run?.event === 'schedule' || (run?.event === 'workflow_dispatch' && run?.display_title === TICK_RUN_NAME);
