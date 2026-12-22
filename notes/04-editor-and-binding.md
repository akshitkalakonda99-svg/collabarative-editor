# 04. The editor: CodeMirror, React, and the binding

Code: `apps/web/src/collab/binding.ts` (the bridge), `Editor.tsx`, `cursors.ts`, `pages/`. Tests: `apps/web/test/binding.test.ts`.

## Two worlds that must agree

- **CodeMirror** (the text box) thinks in **indexes**: "replace characters 0–5 with `HI`".
- **Our CRDT** thinks in **ids**: "insert `H` with id 12@a after id 3@b".

The binding translates both ways, and the hard rule is: **the editor's text and the CRDT's text must always be identical.**

## Local edits: CodeMirror → CRDT

CodeMirror describes every change as a **transaction** with a `ChangeSet`. A single transaction can change several ranges at once (multi-cursor typing, find-and-replace). `iterChanges` gives each range as `(fromA, toA, inserted)`, where positions are in the document **before** the transaction.

The catch: we apply changes to the CRDT one at a time, and each one shifts the text. So we keep a running **offset**:

```ts
let offset = 0;
changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
  const pos = fromA + offset;           // where this range is NOW
  if (toA > fromA) sink.delete(pos, toA - fromA);
  if (inserted.length) sink.insert(pos, inserted.toString());
  offset += inserted.length - (toA - fromA);
});
```

Example: "hello world", two cursors replace `hello` (0–5) with `HI` and add `!` at 11. First change: delete 5 at 0, insert `HI` at 0, offset becomes −3. Second change: 11 + (−3) = 8, insert `!` at 8. Result `HI world!`.

## Remote edits: CRDT → CodeMirror

`applyRemote` returns `TextChange`s, each relative to the text after the previous one. CodeMirror's `ChangeSet.of([...])` expects all positions relative to the *original* document, so instead we build one ChangeSet per change and **compose** them:

```ts
let set = ChangeSet.empty(docLength);
for (const c of changes) set = set.compose(ChangeSet.of(spec(c), set.newLength));
```

One composed transaction means one screen update, and CodeMirror automatically **maps the local cursor** through it: if someone types before my cursor, my cursor moves right with the text.

## Don't echo remote edits back

When we apply a remote edit to the editor, CodeMirror fires the same update event as when the user types. Without care, we'd turn the remote edit into *new* CRDT ops and send it back, an infinite echo. So remote transactions carry an **annotation** (`remoteChange.of(true)`), and the binding skips transactions that have it.

## Self-healing

After applying remote changes, the binding checks the editor text equals the CRDT text. It always should (and the tests check it), but if a bug ever made them drift, the CRDT wins and the editor is reset. In an interview: "defence in depth: the CRDT is the source of truth".

## Remote cursors (`cursors.ts`)

Other people's cursors are drawn as CodeMirror **decorations**: a coloured caret widget with the person's name, and a translucent mark for their selection. Positions come from `client.peerCursors()`, which converts each peer's CRDT anchor ids into current indexes (chapter 02). Between updates, decorations are mapped through local changes so they don't jump.

## Read-only for viewers

The editor starts non-editable. When the server's `sync` says our role, a CodeMirror **Compartment** swaps the `editable` setting without rebuilding the editor. (The server enforces this too; the UI is only for convenience. Never trust the client.)

## Markdown preview and XSS

The preview renders Markdown to HTML with `marked`. That text was written by other people, so it's an attack surface: anyone with edit access could type `<img src=x onerror=alert(document.cookie)>`. The HTML is cleaned with **DOMPurify** before it's inserted. That's the classic defence against **stored XSS**.

## Small choices
- **No router library**: three screens, so `pushState` + a `popstate` listener (10 lines in `router.ts`).
- **Vite dev proxy**: the React app runs on :5173 and the server on :3001, but `/api` and `/ws` are proxied, so the browser sees one origin, exactly like production where one server serves both.
- **Socket URL from the page**: `wss://` when the page is `https://`, so it works deployed.

## Tests

The binding is tested with real CodeMirror state (no browser needed): multi-range transactions, multi-line edits, 300 random transactions compared against CodeMirror's own result, composing remote changes, and the local cursor staying put when someone inserts before it. Browser-level tests with two real browsers come on Day 8.

## Run it

```
npm install
npm run dev
```
Open http://localhost:5173, click **New document**, then open the same link in a second window and type in both.

## Interview questions
1. **How do you translate editor changes into CRDT ops?** Iterate the transaction's ranges with a running offset, because each applied range shifts later positions.
2. **How do remote changes avoid moving the user's cursor?** They're applied as one composed CodeMirror transaction, which maps the selection through the changes.
3. **How do you avoid echoing remote edits back to the server?** Remote transactions are annotated and ignored by the outgoing listener.
4. **How are other users' cursors positioned?** Stored as CRDT ids, converted to indexes on render, drawn as decorations.
5. **The preview renders user-written HTML. Risk?** Stored XSS. Sanitised with DOMPurify.

## Check yourself
1. Why does the binding need a running offset?
2. What would happen without the `remoteChange` annotation?
3. Why is a viewer's read-only editor not enough security on its own?
