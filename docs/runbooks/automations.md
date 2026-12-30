# Automations: the nightly and the weekly retro

Two jobs run on the owner's computer as **scheduled tasks of the Claude app**, not in CI. Each is a prompt in this repository.
They use the owner's own Claude and `gh` sign-ins: no API key and no repository secret exist for them.

| Task    | Prompt                                                   | Schedule               | What it does                                                                                                                                                                          |
| ------- | -------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nightly | [docs/automations/nightly.md](../automations/nightly.md) | every night            | Runs every vitest project three times (end-to-end runs only in CI), `npm audit`, `doctor` and the contract drift check on `dev`; opens one issue only on a failure or a mixed result. |
| Retro   | [docs/automations/retro.md](../automations/retro.md)     | Monday morning, weekly | Reads the week's merged pull requests and their bodies from GitHub; opens one pull request into `dev` with `docs/retros/YYYY-Www.md`.                                                 |

## They run only while the computer is on

A scheduled task of the Claude app runs when the app is open and the computer is awake at the due time. A night the computer
is off is not made up. The nightly's prompt compares today with its last run and says in its issue when days were missed; the
retro writes the ISO week just ended, so a week in which the computer was off on Monday is skipped; write it by hand by running
the prompt with that week named.

## Creating them (once, by the owner)

See "Scheduled tasks" in [setup-checklist.md](setup-checklist.md). In the Claude app, create a scheduled task for each prompt:
the working folder is this repository's checkout, the instruction is "Follow `docs/automations/<name>.md` in this
repository", and the schedule is the one in the table. Agents never create these tasks.

## Changing them

Edit the prompt in `docs/automations/` and merge it like any change; the scheduled task reads the file each run, so nothing in
the app changes. A test (`factory/test/automations.test.mjs`) keeps the required steps in each prompt and keeps any credential
out of them.

## When a run goes wrong

- The nightly opened an issue: read it, fix the failure in a pull request. The nightly never fixes, quarantines or skips.
- The nightly or retro did not run: open the Claude app's scheduled-task list, read the last run, and run it by hand.
- The retro's pull request is wrong: close it and delete its branch `retro/YYYY-Www`; the next run, or a manual one, writes it
  again.
