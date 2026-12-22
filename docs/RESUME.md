# Resume entry

Pick 3–4 bullets. Every number here comes from the repo's tests or `docs/PERFORMANCE.md`. Re-measure on your own machine (HANDS-ON.md, Day 8) and use your numbers.

**Collaborative Editor** · TypeScript, React, Node.js, WebSockets, PostgreSQL, Docker · [github link] · [live link]

- Built a real-time collaborative text editor with a from-scratch **RGA CRDT** that merges concurrent edits without conflicts; verified convergence with **property-based tests** over ~2,900 randomised multi-user scenarios per CI run.
- Designed a **WebSocket sync protocol** with batching, persist-before-ack, sequence-number catch-up and idempotent resends, supporting **offline editing** and live cursors.
- Stored documents with **event sourcing** in PostgreSQL (append-only op log + transactional snapshots); documents survive server restarts and deploys via graceful shutdown.
- Secured with bcrypt, hashed server-side sessions, SameSite cookies, Origin checks against **cross-site WebSocket hijacking**, per-document roles, and per-connection **token-bucket rate limiting**; found and fixed a denial-of-service crash via a limit test.
- Profiled and optimised the CRDT **~900×** (758 µs → 0.8 µs per keystroke at 50k characters); load-tested 50 concurrent users at 68 ms median edit-to-screen latency.
- CI with unit, integration, Postgres and **Playwright two-browser end-to-end tests**, plus a Docker image build-and-run check.

## A direct note on how it was built

The code was written with Claude, an AI assistant, following a design you agreed to. Interviewers increasingly ask how projects were made. Claiming you wrote every line yourself is a risk: one probing question about a detail you didn't write can undo the whole interview. A strong, honest answer:

> "I designed it and built it with an AI assistant. I chose the architecture and the trade-offs, I can walk you through every part, and I made changes myself: [your hands-on tasks]. Happy to go into any piece."

That answer only works if it's true, which is what the notes, the hands-on tasks and the mock interviews are for. Do the hands-on tasks before you put this on your resume.
