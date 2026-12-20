// The one place in the factory that runs the GitHub CLI (`gh`), for a session at a terminal where gh is signed in. It only
// reads: `gh api` GET requests against the current repository. The runner is injectable, so tests pass a fake that answers
// the real `gh api` arguments and never reach the network. gh's own output is never printed or put into an error: a failure
// names the request and the exit code only (its standard error is read, never shown, to tell "not signed in" apart).
import { execFileSync } from "node:child_process";
import { FactoryError } from "./repo.mjs";

const TIMEOUT_MS = 60_000;
/** The default fix line, for the commands that read approval evidence; a caller with no --evidence passes its own. */
const FIX = "Install the GitHub CLI and sign in (gh auth login), or pass the evidence as a file: --evidence <file>.";

/** Run `gh` with the given arguments in `opts.cwd`, no shell, a time limit; answer its standard output. */
export function runGh(args, opts = {}) {
  return execFileSync("gh", args, {
    cwd: opts.cwd,
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * A failure of `gh` as a FactoryError with the fix line `fix`. The error's code, exit status and standard error are read
 * (stderr only to recognise "not signed in"); none of gh's output is ever put into the error.
 */
function ghError(e, what, fix = FIX) {
  if (e?.code === "ENOENT") return new FactoryError("the GitHub CLI (gh) is not installed", fix);
  const stderr = String(e?.stderr ?? "");
  if (e?.status === 4 || /gh auth login|not logged in/i.test(stderr))
    return new FactoryError("gh is not signed in to GitHub", fix);
  if (e?.code === "ETIMEDOUT" || e?.signal === "SIGTERM")
    return new FactoryError(`${what} did not answer within ${TIMEOUT_MS / 1000} seconds`, fix);
  return new FactoryError(`${what} failed (exit ${e?.status ?? "unknown"})`, fix);
}

/**
 * A read-only client of the current repository through `gh`, with the same `repo`, `get` and `getAll` as `client()` in
 * approval-github.mjs, so `fetchEvidence` and `candidatePulls` work with it unchanged. `run(args)` answers gh's stdout.
 * `cwd` is the repository whose GitHub project is asked (the factory's --root), so git and gh read the same repository.
 * `fix` is the fix line of every failure; the default sends the person to --evidence, which only the approval commands take.
 * @param {{ run?: (args: string[], opts: { cwd?: string }) => string, cwd?: string, fix?: string }} [o]
 */
export function ghClient({ run = runGh, cwd, fix = FIX } = {}) {
  const gh = (args) => run(args, { cwd });
  const call = (args, what) => {
    let text;
    try {
      text = gh(args);
    } catch (e) {
      throw ghError(e, what, fix);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new FactoryError(`${what} did not answer JSON`, fix);
    }
  };
  let repo = null;
  return {
    /** owner/name of the current repository, asked of gh once, when first read. */
    get repo() {
      if (repo === null) {
        try {
          repo = String(gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])).trim();
        } catch (e) {
          throw ghError(e, "gh repo view", fix);
        }
      }
      return repo;
    },
    get: async (p) => call(["api", `repos/{owner}/{repo}${p}`], `gh api ${p}`),
    /** Every page of a list endpoint: --paginate --slurp answers a list of pages, flattened here. */
    async getAll(p) {
      const pages = call(["api", "--paginate", "--slurp", `repos/{owner}/{repo}${p}`], `gh api ${p}`);
      if (!Array.isArray(pages) || !pages.every(Array.isArray))
        throw new FactoryError(`gh api ${p} did not answer a list of pages`, fix);
      return pages.flat();
    },
  };
}
