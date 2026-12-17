// A stand-in for `git` that plays a remote which does not answer (spec 089). Used as the git binary of a write to the data
// branch: for one named git command it sleeps, the first `times` times it is asked, and otherwise runs the real git with the
// same arguments. `when` is "before" (the command never reached the remote) or "after" (it reached the remote, and the
// answer never came). No network and no mock of git: every command that is not delayed is the real one.
//   node slow-git.mjs <count file> <command> <ms> <times> <before|after> <git arguments...>
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [countFile, command, ms, times, when, ...args] = process.argv.slice(2);

/** The git subcommand: the first argument that is not an option (`-c name=value` takes one argument). */
function subcommand(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "-c" || argv[i] === "-C") i++;
    else if (!argv[i].startsWith("-")) return argv[i];
  }
  return "";
}

const sleep = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(ms));
const real = () => spawnSync("git", args, { stdio: "inherit" }).status ?? 1;

const asked = existsSync(countFile) ? Number(readFileSync(countFile, "utf8")) : 0;
const slow = subcommand(args) === command && asked < Number(times);
if (slow) writeFileSync(countFile, String(asked + 1));

if (slow && when === "before") sleep();
const status = real();
if (slow && when === "after") sleep();
process.exit(status);
