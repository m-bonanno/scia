# Scia — Core CLAUDE.md (`packages/core`)

Loaded when working under `packages/core/`. **Extends** the root `CLAUDE.md`.

The domain: how a file's segments are split while it downloads, how many connections fetch it, what the queue starts next, how fast a transfer is and how it is held under a limit, what a file may be called on Windows and Linux, what kind of file it is, how long a rename waits for a file another program holds, how the text of the engine's events is read, what of an error's stack a log may say. **Pure TypeScript.**

- **No IO, no frameworks, no runtime.** No `node:*`, no `electron`, no `zod`, no `fetch`, no `URL`, no DOM. ESLint enforces it. The same code runs in the engine, in the page and in the extension's service worker.
- **No clock.** A function that needs the time takes it as an argument (`SpeedMeter.record(bytes, atMs)`). `new Date()` and `Date.now()` are lint errors here.
- **Enums are `as const` objects** with a type of the same name (`DownloadStatus`, `FileKind`): `erasableSyntaxOnly` forbids `enum`, and the values cross the wire as strings.
- **Immutable values.** A `Segment` is replaced, never mutated; a function returns a new array.
- **Every exported function has a spec** that reads as the rule it implements, edge cases included (the empty file, the size that does not divide, the reserved device name).
- **A name from a host that decides something is read as the system will read it.** `fileKindOfName` takes the last extension, whatever stands before it, and a list that is a safety rule — what counts as a program — is drawn from the system (`PATHEXT`, what its shell runs), not from memory.
- **What a host or a page hands over is read in linear time** (#383): the domain runs on the engine's one thread, in the page and in the extension's service worker. No regular expression that is free to start anywhere and repeats a class before something that may not come (`/[. ]+$/`, `([A-Z0-9-]+)=`): a run of 100,000 characters took 4 to 7 seconds. A trailing run is trimmed by `withoutTrailing`, and a spec times a hostile text, seen failing against the old expression.
- A concept used by two apps belongs here; a concept used by one stays in that app until a second caller exists.
- **A rule that waits takes its IO and its wait as arguments.** `whenFree` (#307) decides which refusals of a rename or a removal heal by waiting — `EPERM`, `EACCES`, `EBUSY`, what Windows answers while another program holds the file — how long between tries and how many; the engine and main each hand it their `rename` and their `sleep`, and its spec a clock of its own.
