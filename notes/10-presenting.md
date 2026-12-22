# 10. Owning and presenting the project

You now have: the code, chapters 00–09 explaining it from zero, `docs/DECISIONS.md` (44 decisions with their downsides), `docs/PERFORMANCE.md` (real numbers), and three documents for interviews:

- `docs/INTERVIEW.md`: 45 likely questions with short answers, each pointing to the chapter behind it.
- `docs/WALKTHROUGH.md`: a 5-minute presentation with a live demo.
- `docs/RESUME.md`: resume bullets built from measured numbers, plus a note on answering "how did you build it?" honestly.

## A plan for the next two weeks

1. **Read** chapters 00 → 09 in order, one or two a day. After each, answer its "Check yourself" questions out loud without looking.
2. **Do the hands-on tasks** in `HANDS-ON.md`. They're what turns "I read about it" into "I changed it and here's what broke". Run `npm run check` after each.
3. **Measure on your Mac** (Day 8 task), so the numbers you quote are yours.
4. **Deploy** (Day 9 task) and put the live link on your resume.
5. **Mock interviews**: ask Claude for a mock interview on this project. Start with the overview questions, then let it dig into one area per session (CRDT, sync, security, persistence).
6. **Rehearse the walkthrough** with a timer until it fits in five minutes.

## How to tell you're ready
- You can draw the architecture from memory and trace one keystroke end to end.
- You can explain the RGA tie-break and why tombstones exist, with a two-person example on a whiteboard.
- For any line in `DECISIONS.md`, you can give the alternative and the downside.
- You've done every hands-on task, so "tell me about something you changed" has real answers.
