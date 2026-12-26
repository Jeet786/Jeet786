// The approved live site as pushed to GitHub (commit 6762b72). Migration and
// reconciliation read the original files from git, so they stay reproducible
// after Stage 8 changed js/main.js (prices now come from the CMS).
import { execFileSync } from 'node:child_process';

export const ORIGINAL_COMMIT = '6762b72';

/** The file's exact bytes at the original commit (a Buffer, or a string with an encoding). */
export function readOriginal(path, encoding) {
  const buf = execFileSync('git', ['show', `${ORIGINAL_COMMIT}:${path}`], { maxBuffer: 64 * 1024 * 1024 });
  return encoding ? buf.toString(encoding) : buf;
}
