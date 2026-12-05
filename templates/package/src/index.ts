import type { Reporter } from 'e2e';

/** Writes `status.txt` into the run's output directory with the run's final status. */
export function statusReporter(): Reporter {
  return {
    name: '__PACKAGE_NAME__',
    reportFiles: (run) => [{ path: 'status.txt', content: `${run.status}\n`, label: 'Status' }],
  };
}
