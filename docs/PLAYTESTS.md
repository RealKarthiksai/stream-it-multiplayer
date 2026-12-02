# Real-Group Playtest Protocol

## Facilitator requirement

Run at least **8 real groups** with **3–8 participants per group**. Do not fabricate
participants or substitute synthetic load, screenshots, or unit tests for observed play.
Record the candidate, date, group size, devices, venue, and whether the group rematched
before or after prompts.

## Before play

1. Brief the group on the objective and obtain consent to observe.
2. Mark the start time and verify every participant can join.
3. Do not tell the group which candidate is expected to win.
4. Use the local scorecard:
   `npx tsx scripts/playtest-scorecard.ts --candidate "Mega Arena" --group-size 4`

## Observation protocol

- Use a single uninterrupted opening match for the first-play timing sample.
- Record the timestamp of first successful movement/action.
- Observe one match, then offer a rematch without coaching five times.
- Count players and spectators who participate in the crowd/rematch loop.
- Capture only consented clips and use a neutral filename/session ID.
- Record decisive moments, near-misses, confusion, and whether players needed help.
- End with the three questions below; do not prompt answers.

## Three post-play questions

1. What did you want to do before you understood the controls?
2. What moment was most memorable?
3. Would you choose to rematch, and why or why not?
