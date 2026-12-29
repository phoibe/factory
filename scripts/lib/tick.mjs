// A tick: the guard's regular pass (issue #754). The factory's wake-ups start one, as a
// `workflow_dispatch` of factory.yml with this payload. factory.yml names such a dispatched run TICK_RUN_NAME (its
// `run-name`), the only thing a run listing shows of its payload. A stopped tick is never re-run: the next one does
// the same work.
export const TICK_PAYLOAD = '{"tick":true}';
export const TICK_RUN_NAME = 'Factory tick';

// `run`: a workflow run as GitHub lists it. A scheduled run (a project's own suite at a fixed hour) counts like a tick:
// cancelled, it is not re-run either.
export const isTickRun = (run) => run?.event === 'schedule' || (run?.event === 'workflow_dispatch' && run?.display_title === TICK_RUN_NAME);
