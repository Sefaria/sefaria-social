// The one place in the factory that runs the GitHub CLI (`gh`), for a session at a terminal where gh is signed in. It only
// reads: `gh api` GET requests against the current repository. The runner is injectable, so tests pass a fake that answers
// the real `gh api` arguments and never reach the network. gh's own output is never printed or put into an error: a failure
// names the request and the exit code only.
import { execFileSync } from "node:child_process";
import { FactoryError } from "./repo.mjs";

const TIMEOUT_MS = 60_000;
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

/** A failure of `gh` as a FactoryError with a fix line. Only the error's code and exit status are read, never its output. */
function ghError(e, what) {
  if (e?.code === "ENOENT") return new FactoryError("the GitHub CLI (gh) is not installed", FIX);
  const stderr = String(e?.stderr ?? "");
  if (e?.status === 4 || /gh auth login|not logged in/i.test(stderr))
    return new FactoryError("gh is not signed in to GitHub", FIX);
  if (e?.code === "ETIMEDOUT" || e?.signal === "SIGTERM")
    return new FactoryError(`${what} did not answer within ${TIMEOUT_MS / 1000} seconds`, FIX);
  return new FactoryError(`${what} failed (exit ${e?.status ?? "unknown"})`, FIX);
}

/**
 * A read-only client of the current repository through `gh`, with the same `repo`, `get` and `getAll` as `client()` in
 * approval-github.mjs, so `fetchEvidence` and `candidatePulls` work with it unchanged. `run(args)` answers gh's stdout.
 * `cwd` is the repository whose GitHub project is asked (the factory's --root), so git and gh read the same repository.
 * @param {{ run?: (args: string[], opts: { cwd?: string }) => string, cwd?: string }} [o]
 */
export function ghClient({ run = runGh, cwd } = {}) {
  const gh = (args) => run(args, { cwd });
  const call = (args, what) => {
    let text;
    try {
      text = gh(args);
    } catch (e) {
      throw ghError(e, what);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new FactoryError(`${what} did not answer JSON`, FIX);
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
          throw ghError(e, "gh repo view");
        }
      }
      return repo;
    },
    get: async (p) => call(["api", `repos/{owner}/{repo}${p}`], `gh api ${p}`),
    /** Every page of a list endpoint: --paginate --slurp answers a list of pages, flattened here. */
    async getAll(p) {
      const pages = call(["api", "--paginate", "--slurp", `repos/{owner}/{repo}${p}`], `gh api ${p}`);
      if (!Array.isArray(pages) || !pages.every(Array.isArray))
        throw new FactoryError(`gh api ${p} did not answer a list of pages`, FIX);
      return pages.flat();
    },
  };
}
