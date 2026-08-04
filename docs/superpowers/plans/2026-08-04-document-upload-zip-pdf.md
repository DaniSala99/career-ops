# CV/Cover-Letter Zip + Cover-Letter PDF Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user upload their canonical CV and cover letter as a `.zip` of their LaTeX project (main file + assets like images/`.cls`/fonts), and add a PDF-as-is path for the cover letter mirroring the CV's existing one — so both documents support "zip" and "PDF" the same way.

**Architecture:** Reuse the two upload shapes that already exist and are already verified end-to-end: the CV's single-`content`-column `.tex` storage (`documents.content`) and `pdf_uploaded` short-circuit, and the cover letter's directory-bundle storage (`documents.fileUrl` pointing at `server/storage/<...>/`, via `saveDirectoryFiles`/`copyDirectoryFiles`/`readDirectoryFile` in `src/lib/file-storage.mjs`). A zip upload is just a third way to *populate* those same shapes — extract it into the same `{name, buffer}[]` shape the multipart handlers already build, then feed it through the existing `uploadCanonicalCv`/`uploadCanonicalCoverLetter` machinery (new for CV: also carries sibling asset files, so CV canonical storage grows a directory alongside its existing `content` column instead of being replaced by one). No new database tables; no changes to `cvFormatEnum` (still just `latex`/`pdf_uploaded` for both `cv` and `cover_letter` kinds — `documents.format` already doubles for both since D8's schema was written kind-agnostic).

**Tech Stack:** Fastify + `@fastify/multipart` (existing), a new `adm-zip` dependency (in-memory synchronous zip reading — no existing zip library in this repo), Drizzle/Postgres (unchanged schema), React/TypeScript frontend (existing `queries.ts`/`SettingsPage.tsx`/`TrackerPage.tsx` patterns).

## Global Constraints

- **Never fabricate, never restructure the user's LaTeX** — this feature only changes *how bytes get into storage*, never what `run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs` do with them (D8 in `server/DECISIONS.md` is untouched).
- **Flat storage only, same as the existing cover-letter bundle**: `saveDirectoryFiles` already strips path segments via `basename()`. A zip with nested folders gets flattened; if that collides two entries onto the same filename, reject the upload with a clear error rather than silently overwriting one.
- **This project has no JS test framework** (checked: no `*.test.mjs`, no `test` script in `server/package.json`). Follow the codebase's own established verification pattern instead of introducing one: `node --check` for syntax on every touched file, then live verification via `curl` against the real dev Postgres (already running in this environment) — never mocked. Each task's "test" steps reflect this.
- **Multipart size limit**: `app.mjs` already caps uploads at `5 * 1024 * 1024` bytes / 10 files (`app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 10 } })`). A zip counts as one file under that cap — fine for a LaTeX project (source + a few small images), not touched by this plan.
- **Dev server**: already running via `npm run dev` (PID under `node --watch src/app.mjs`) on `localhost:3000`, with Postgres/Redis up via `npm run infra:up`. `--watch` picks up every file change automatically — no manual restart needed between tasks, but re-run the relevant `curl` after each save to confirm it picked up the change (watch for the log line in `/tmp/claude-1000/-workspaces-career-ops/353d71fd-9fef-4a05-a61b-e2f804bb5318/scratchpad/server.log` or wherever your session's server log lives).
- **Dev auth session**: `dev@career-ops.local` / `localdev12345` (seeded via `npm run seed:dev-user`). Get a fresh cookie jar with:
  ```bash
  curl -s -c /tmp/dev-session.txt -X POST http://localhost:3000/api/auth/sign-in/email \
    -H 'content-type: application/json' \
    -d '{"email": "dev@career-ops.local", "password": "localdev12345"}' -o /dev/null -w "login: %{http_code}\n"
  ```

---

## File Structure

- **Create:** `server/src/lib/zip-extract.mjs` — shared zip → `{name, buffer}[]` extraction, used by both CV and cover-letter zip uploads.
- **Modify:** `server/package.json` — add `adm-zip` dependency.
- **Modify:** `server/src/modules/tailor/errors.mjs` — add `InvalidPdfError` (moved here from `run-cv-tailor.mjs` so `run-cover-letter-tailor.mjs` can reuse it without a cross-import) and zip-related error classes.
- **Modify:** `server/src/modules/tailor/run-cv-tailor.mjs` — `uploadCanonicalCvZip`, directory-aware compile path in `tailorCvForApplication`, new `compileCvBundleAndStore`.
- **Modify:** `server/src/modules/tailor/run-cover-letter-tailor.mjs` — `uploadCanonicalCoverLetterZip`, `uploadCanonicalCoverLetterPdf`, `attachUploadedCoverLetterPdf`, reordered `tailorCoverLetterForApplication` early-return.
- **Modify:** `server/src/modules/tailor/documents-repo.mjs` — `CANONICAL_FORMATS_BY_KIND.cover_letter` gains `'pdf_uploaded'`.
- **Modify:** `server/src/modules/tailor/routes.mjs` — 3 new routes (`/cv/upload-zip`, `/cover-letter/upload-zip`, `/cover-letter/upload-pdf`), `/cover-letter/canonical`'s `pdf_uploaded` branch, error-handler updates.
- **Modify:** `swipe-web/src/lib/queries.ts` — 3 new upload functions, type updates.
- **Modify:** `swipe-web/src/pages/SettingsPage.tsx` — new upload buttons in `DocumentsSection`.
- **Modify:** `swipe-web/src/pages/TrackerPage.tsx` — cover-letter diff guard + `tailored`/`reason` passthrough.

---

### Task 1: Shared zip-extraction helper + shared errors

**Files:**
- Create: `server/src/lib/zip-extract.mjs`
- Modify: `server/src/modules/tailor/errors.mjs`
- Modify: `server/package.json`

**Interfaces:**
- Produces: `extractZipEntries(buffer: Buffer): Array<{name: string, buffer: Buffer}>` — every later task's zip handling calls this.
- Produces: `InvalidZipError`, `DuplicateFilenameInZipError` (from `zip-extract.mjs`); `InvalidPdfError` (from `errors.mjs`, moved from `run-cv-tailor.mjs`).

- [ ] **Step 1: Add the `adm-zip` dependency**

```bash
cd /workspaces/career-ops/server && npm install adm-zip
```

- [ ] **Step 2: Write `server/src/lib/zip-extract.mjs`**

```js
import AdmZip from 'adm-zip';
import { basename } from 'node:path';

/**
 * Junk entries real-world zip tools add that the caller never wants treated
 * as real files (macOS Finder's "Compress" adds both).
 */
function isJunkEntry(entryName) {
  return entryName.startsWith('__MACOSX/') || basename(entryName) === '.DS_Store';
}

export class InvalidZipError extends Error {
  constructor(reason) {
    super(`could not read the uploaded file as a zip archive: ${reason}`);
    this.name = 'InvalidZipError';
  }
}

export class DuplicateFilenameInZipError extends Error {
  constructor(name) {
    super(`zip contains two entries that both flatten to the filename "${name}" — this project only supports a flat file layout (nested folders are flattened by filename), rename one of them and re-upload`);
    this.name = 'DuplicateFilenameInZipError';
  }
}

/**
 * Extracts every real file entry from a zip buffer into the same
 * `{name, buffer}[]` shape the existing multipart bundle handlers
 * (uploadCanonicalCoverLetter, etc.) already expect — a zip is just a third
 * way to produce that shape, alongside individual multipart fields.
 *
 * Flattens nested paths to their basename (matching saveDirectoryFiles'
 * own flattening, see file-storage.mjs) and skips directory entries and
 * known junk (__MACOSX/, .DS_Store). Throws DuplicateFilenameInZipError if
 * flattening would collide two different entries onto the same name —
 * silently picking one would silently drop a file the user uploaded.
 *
 * @param {Buffer} buffer
 * @returns {Array<{name: string, buffer: Buffer}>}
 */
export function extractZipEntries(buffer) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch (err) {
    throw new InvalidZipError(err.message);
  }

  const seen = new Map(); // flattened name -> original entry name, for the collision error message
  const files = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    if (isJunkEntry(entry.entryName)) continue;
    const name = basename(entry.entryName);
    if (!name) continue; // defensive — a stray entry with no basename
    if (seen.has(name) && seen.get(name) !== entry.entryName) {
      throw new DuplicateFilenameInZipError(name);
    }
    seen.set(name, entry.entryName);
    files.push({ name, buffer: entry.getData() });
  }
  return files;
}
```

- [ ] **Step 3: Move `InvalidPdfError` into `errors.mjs` and add it there**

Read `server/src/modules/tailor/errors.mjs` first (it currently has `ApplicationNotFoundError` and `InsufficientJdError`). Add:

```js
export class InvalidPdfError extends Error {
  constructor() {
    super('the uploaded file is not a valid PDF (missing the %PDF- header)');
    this.name = 'InvalidPdfError';
  }
}
```

- [ ] **Step 4: Update `run-cv-tailor.mjs` to import `InvalidPdfError` from `errors.mjs` instead of defining it locally**

In `server/src/modules/tailor/run-cv-tailor.mjs`, delete the local `export class InvalidPdfError extends Error { ... }` block, and add `InvalidPdfError` to the existing `import { ApplicationNotFoundError, InsufficientJdError } from './errors.mjs';` line:

```js
import { ApplicationNotFoundError, InsufficientJdError, InvalidPdfError } from './errors.mjs';
```

- [ ] **Step 5: Update `routes.mjs`'s import of `InvalidPdfError`**

In `server/src/modules/tailor/routes.mjs`, `InvalidPdfError` is currently imported from `./run-cv-tailor.mjs`. Since Task 1 Step 4 removed the local class there (it now re-exports nothing under that name), change the routes.mjs import to pull it straight from `./errors.mjs` instead — add it to whichever import line already pulls `ApplicationNotFoundError`/`InsufficientJdError` from `./errors.mjs` (check the current import list at the top of the file first; it currently only imports `ApplicationNotFoundError, InsufficientJdError` from `./errors.mjs` and `InvalidPdfError` from `./run-cv-tailor.mjs` — move it across).

- [ ] **Step 6: Syntax-check everything touched**

```bash
cd /workspaces/career-ops/server
node --check src/lib/zip-extract.mjs
node --check src/modules/tailor/errors.mjs
node --check src/modules/tailor/run-cv-tailor.mjs
node --check src/modules/tailor/routes.mjs
```
Expected: no output (success) from all four.

- [ ] **Step 7: Live sanity check of `extractZipEntries`**

```bash
cd /tmp && rm -rf zip-test && mkdir zip-test && cd zip-test
echo '\documentclass{article}\begin{document}hi\end{document}' > cv.tex
mkdir sub && echo 'fake-image-bytes' > sub/logo.png
zip -r test.zip cv.tex sub/logo.png >/dev/null
node -e "
import('/workspaces/career-ops/server/src/lib/zip-extract.mjs').then(async ({ extractZipEntries }) => {
  const { readFileSync } = await import('node:fs');
  const entries = extractZipEntries(readFileSync('test.zip'));
  console.log(entries.map(e => ({ name: e.name, size: e.buffer.length })));
});
"
```
Expected: `[ { name: 'cv.tex', size: 60 }, { name: 'logo.png', size: 18 } ]` (exact byte sizes may differ slightly, but two entries named `cv.tex` and `logo.png`, no `sub/` prefix — confirms flattening works).

- [ ] **Step 8: Commit**

```bash
cd /workspaces/career-ops
git add server/src/lib/zip-extract.mjs server/src/modules/tailor/errors.mjs server/src/modules/tailor/run-cv-tailor.mjs server/src/modules/tailor/routes.mjs server/package.json server/package-lock.json
git commit -m "Add shared zip-extraction helper and move InvalidPdfError to errors.mjs"
```

---

### Task 2: CV zip upload (backend)

**Files:**
- Modify: `server/src/modules/tailor/run-cv-tailor.mjs`
- Modify: `server/src/modules/tailor/routes.mjs`

**Interfaces:**
- Consumes: `extractZipEntries(buffer)` from Task 1; `saveDirectoryFiles(relDir, files)` (already exported by `file-storage.mjs`, currently only used by the cover-letter path); `detectFamily`, `extractSlots` (already imported in `run-cv-tailor.mjs`).
- Produces: `uploadCanonicalCvZip(userId, zipBuffer): Promise<{id, family, slotCount, assetCount, createdAt, ...}>` — Task 3 does NOT depend on this (it only depends on the canonical document's `fileUrl` being set, which this produces), but the frontend task does.
- Produces: `ZipTexCountError` — a new exported error class from `run-cv-tailor.mjs`.

- [ ] **Step 1: Add the new error class and imports to `run-cv-tailor.mjs`**

Near the top of `server/src/modules/tailor/run-cv-tailor.mjs`, alongside the other error class definitions (`UnsupportedLatexLayoutError`, `StructuringError`, etc.), add:

```js
export class ZipTexCountError extends Error {
  constructor(count, names) {
    const detail = count === 0
      ? 'no .tex file found in the zip'
      : `zip must contain exactly one .tex file, found ${count}: ${names.join(', ')}`;
    super(`CV zip upload: ${detail}`);
    this.name = 'ZipTexCountError';
  }
}
```

Add `saveDirectoryFiles` to the existing `import { saveFile, readStoredFile } from '../../lib/file-storage.mjs';` line (becomes `import { saveFile, readStoredFile, saveDirectoryFiles } from '../../lib/file-storage.mjs';`), and add a new import:

```js
import { extractZipEntries } from '../../lib/zip-extract.mjs';
```

- [ ] **Step 2: Write `uploadCanonicalCvZip`**

Add this function right after `uploadCanonicalCv` in `run-cv-tailor.mjs`:

```js
/**
 * Same canonical-CV upload as uploadCanonicalCv, but from a zip of the
 * user's whole LaTeX project instead of a bare .tex file — so
 * \includegraphics/custom .cls/font files work. Requires exactly one .tex
 * entry (that becomes the tailorable source, same validation as the plain
 * upload); everything else is stored as a sibling asset in the same
 * directory, so tectonic/pdflatex's cwd-relative asset resolution
 * (generate-latex.mjs runs the compiler with cwd = the .tex file's own
 * directory) picks them up automatically at compile time — no path
 * rewriting needed.
 */
export async function uploadCanonicalCvZip(userId, zipBuffer) {
  const entries = extractZipEntries(zipBuffer);
  const texEntries = entries.filter((e) => e.name.toLowerCase().endsWith('.tex'));
  if (texEntries.length !== 1) {
    throw new ZipTexCountError(texEntries.length, texEntries.map((e) => e.name));
  }
  const texContent = texEntries[0].buffer.toString('utf-8');

  const family = detectFamily(texContent);
  if (!family) throw new UnsupportedLatexLayoutError();
  const slots = extractSlots(texContent, family);

  const assets = entries.filter((e) => e !== texEntries[0]);
  const docId = randomUUID();
  const relDir = `${userId}/canonical/cv/${docId}`;
  await saveDirectoryFiles(relDir, [{ name: 'cv.tex', buffer: texEntries[0].buffer }, ...assets]);

  const document = await createDocument(userId, {
    id: docId, kind: 'cv', format: 'latex', content: texContent, fileUrl: relDir,
  });
  return { ...document, family, slotCount: slots.length, assetCount: assets.length };
}
```

- [ ] **Step 3: Add the route**

In `server/src/modules/tailor/routes.mjs`, import `uploadCanonicalCvZip` and `ZipTexCountError` from `./run-cv-tailor.mjs` (add to the existing import block from that file), and import `InvalidZipError, DuplicateFilenameInZipError` from `../../lib/zip-extract.mjs`. Add the route right after the existing `app.post('/cv/upload-pdf', ...)` block:

```js
  app.post('/cv/upload-zip', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a .zip of your LaTeX project) is required' };
    }
    const buffer = await data.toBuffer();
    const result = await uploadCanonicalCvZip(request.userId, buffer);
    reply.code(201);
    return result;
  });
```

Add `ZipTexCountError`, `InvalidZipError`, `DuplicateFilenameInZipError` to the existing 422-error `instanceof` chain in `setErrorHandler` (the block that already lists `UnsupportedLatexLayoutError`, `InvalidPdfError`, `MissingBundleFilesError`, etc.) — append `|| err instanceof ZipTexCountError || err instanceof InvalidZipError || err instanceof DuplicateFilenameInZipError` to that condition.

- [ ] **Step 4: Syntax-check**

```bash
cd /workspaces/career-ops/server
node --check src/modules/tailor/run-cv-tailor.mjs
node --check src/modules/tailor/routes.mjs
```
Expected: no output from either.

- [ ] **Step 5: Live verification against the real dev server**

```bash
cd /tmp/zip-test
# Reuse test.zip from Task 1 Step 7, or rebuild a minimal one with a real
# resumeSubheading-family CV — grab the fixture already used elsewhere in
# this repo if one exists under server/ test fixtures, or write a minimal:
cat > cv-real.tex <<'EOF'
\documentclass{article}
\pdfgentounicode=1
\begin{document}
\resumeSubheading{Company}{2020}{Role}{City}
\resumeItem{Did a thing}
\end{document}
EOF
zip -j cv-real.zip cv-real.tex >/dev/null

curl -s -c /tmp/dev-session.txt -X POST http://localhost:3000/api/auth/sign-in/email \
  -H 'content-type: application/json' \
  -d '{"email": "dev@career-ops.local", "password": "localdev12345"}' -o /dev/null -w "login: %{http_code}\n"

curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/cv/upload-zip \
  -F "file=@cv-real.zip" -w "\nstatus: %{http_code}\n"
```
Expected: `status: 201` and a JSON body with `"format":"latex"`, `"family"` set to a detected family (or check the actual detectFamily rules if this minimal fixture isn't recognized — if it returns 422 `UnsupportedLatexLayoutError`, that's the zip-extraction path working correctly and rejecting an unsupported layout, which is also a valid pass; adjust the fixture to match one of the three supported families exactly if you want the 201 path exercised too).

Also verify the multi-.tex rejection:
```bash
cd /tmp/zip-test
cp cv-real.tex cv-real-2.tex
zip -j cv-two.zip cv-real.tex cv-real-2.tex >/dev/null
curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/cv/upload-zip \
  -F "file=@cv-two.zip" -w "\nstatus: %{http_code}\n"
```
Expected: `status: 422` with an error message mentioning "found 2".

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/tailor/run-cv-tailor.mjs server/src/modules/tailor/routes.mjs
git commit -m "Add CV zip upload (LaTeX project with assets)"
```

---

### Task 3: CV tailoring compiles with sibling assets when the canonical CV came from a zip

**Files:**
- Modify: `server/src/modules/tailor/run-cv-tailor.mjs`

**Interfaces:**
- Consumes: `canonical.fileUrl` (set by Task 2's `uploadCanonicalCvZip`, `null` for the plain `.tex` upload path — this task must not change behavior when it's `null`); `copyDirectoryFiles`, `resolveStoragePath` from `file-storage.mjs` (already exported, only used by the cover-letter file today).
- Produces: nothing new consumed elsewhere — this is the compile-path branch inside `tailorCvForApplication`, whose external return shape is unchanged.

- [ ] **Step 1: Add the missing imports**

In `server/src/modules/tailor/run-cv-tailor.mjs`, extend the existing `import { saveFile, readStoredFile, saveDirectoryFiles } from '../../lib/file-storage.mjs';` (from Task 2) to also pull in `copyDirectoryFiles, resolveStoragePath`:

```js
import { saveFile, readStoredFile, saveDirectoryFiles, copyDirectoryFiles, resolveStoragePath } from '../../lib/file-storage.mjs';
```

- [ ] **Step 2: Add `compileCvBundleAndStore`, mirroring `run-cover-letter-tailor.mjs`'s `compileBundleAndStore`**

Add this function right after the existing `compileTexAndStore` function in `run-cv-tailor.mjs`:

```js
/**
 * Compiles a CV bundle that already lives in real storage (a zip-uploaded
 * canonical CV's per-application copy, see tailorCvForApplication) — no
 * temp-dir round trip needed, unlike compileTexAndStore's single-file case,
 * because the sibling assets (images, .cls, etc.) already sit next to
 * cv.tex in outRelDir, and generate-latex.mjs's compileLatexFile runs the
 * LaTeX engine with cwd = the .tex file's own directory, so relative asset
 * references resolve correctly with no path rewriting.
 */
async function compileCvBundleAndStore(userId, applicationId, outRelDir, patchedTex) {
  const absDir = resolveStoragePath(outRelDir);
  const texPath = join(absDir, 'cv.tex');
  const pdfPath = join(absDir, 'cv.pdf');
  const report = await compileLatexFile(texPath, patchedTex, pdfPath, true);
  if (!report.compiled) {
    return { compiled: false, error: report.compileError || (report.issues || []).join('; ') || 'unknown error' };
  }

  const pdfBuffer = await readFile(pdfPath);
  const pdfDocId = randomUUID();
  const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
  await saveFile(storageRelPath, pdfBuffer);
  const pdfDocument = await createDocument(userId, {
    id: pdfDocId, applicationId, kind: 'cv', format: 'pdf', fileUrl: storageRelPath,
  });
  return { compiled: true, pdfDocument, pageCount: report.pdf?.pageCount };
}
```

- [ ] **Step 3: Branch in `tailorCvForApplication`**

In `run-cv-tailor.mjs`, find this existing block near the end of `tailorCvForApplication` (after `const patchedTex = applyPatches(...)`):

```js
  const document = await createDocument(userId, {
    applicationId,
    kind: 'cv',
    format: 'latex',
    content: patchedTex,
  });

  const compile = await compileTexAndStore(userId, applicationId, patchedTex);
```

Replace it with:

```js
  let document;
  let compile;
  if (canonical.fileUrl) {
    // Canonical CV came from a zip (Task 2) — its assets live in
    // canonical.fileUrl; copy them into a fresh per-application directory
    // alongside the patched cv.tex and compile there (compileCvBundleAndStore),
    // same "every application keeps exactly what was used, forever"
    // principle as attachUploadedCvPdf and the cover-letter bundle path.
    const outDocId = randomUUID();
    const outRelDir = `${userId}/${applicationId}/cv/${outDocId}`;
    await copyDirectoryFiles(canonical.fileUrl, outRelDir, ['cv.tex']);
    await saveDirectoryFiles(outRelDir, [{ name: 'cv.tex', buffer: Buffer.from(patchedTex, 'utf-8') }]);
    document = await createDocument(userId, {
      id: outDocId, applicationId, kind: 'cv', format: 'latex', content: patchedTex, fileUrl: outRelDir,
    });
    compile = await compileCvBundleAndStore(userId, applicationId, outRelDir, patchedTex);
  } else {
    document = await createDocument(userId, {
      applicationId, kind: 'cv', format: 'latex', content: patchedTex,
    });
    compile = await compileTexAndStore(userId, applicationId, patchedTex);
  }
```

The function's final `return { document, tailored: true, ... compile }` statement below this needs no change — `document` and `compile` are now populated by one of the two branches instead of unconditionally.

- [ ] **Step 4: Syntax-check**

```bash
cd /workspaces/career-ops/server && node --check src/modules/tailor/run-cv-tailor.mjs
```
Expected: no output.

- [ ] **Step 5: Live verification — tailor an application using the zip-uploaded canonical CV from Task 2**

```bash
# Reuses /tmp/dev-session.txt from Task 2. Find a real applicationId to
# tailor against — list the dev user's tracked applications:
curl -s -b /tmp/dev-session.txt http://localhost:3000/applications | python3 -c "import json,sys; d=json.load(sys.stdin); print(d[0]['application']['id'] if d else 'NO APPLICATIONS — swipe right on a job in the UI first')"
```

Take that `applicationId` and:
```bash
APP_ID=<paste the id>
curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/$APP_ID/cv -w "\nstatus: %{http_code}\n"
```
Expected: `status: 200` with `"tailored":true` and a `compile` object. If `compile.compiled` is `false` because no LaTeX engine is installed in this environment, that's an accepted honest failure (same as every other LaTeX compile path in this project's history) — the important check is that `compile.error` does NOT mention a missing asset file (e.g. no "File `logo.png' not found" from tectonic/pdflatex), which would mean the asset-copying step didn't work. Confirm the copied bundle actually contains the asset:
```bash
ls /workspaces/career-ops/server/storage/*/$APP_ID/cv/*/
```
Expected: the directory listing includes `cv.tex` and, if your test zip's tex referenced one, the asset file(s) — confirming `copyDirectoryFiles` ran.

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/tailor/run-cv-tailor.mjs
git commit -m "Compile CV tailoring with sibling assets when the canonical CV is a zip upload"
```

---

### Task 4: Cover-letter zip upload (backend)

**Files:**
- Modify: `server/src/modules/tailor/run-cover-letter-tailor.mjs`
- Modify: `server/src/modules/tailor/routes.mjs`

**Interfaces:**
- Consumes: `extractZipEntries(buffer)` from Task 1; the existing `uploadCanonicalCoverLetter(userId, files)` (unchanged — this task's function is a thin wrapper around it).
- Produces: `uploadCanonicalCoverLetterZip(userId, zipBuffer): Promise<{id, files, createdAt, ...}>` (same response shape as the existing `/cover-letter/upload`).

- [ ] **Step 1: Add the import**

In `server/src/modules/tailor/run-cover-letter-tailor.mjs`, add:

```js
import { extractZipEntries } from '../../lib/zip-extract.mjs';
```

- [ ] **Step 2: Write `uploadCanonicalCoverLetterZip`**

Add right after `uploadCanonicalCoverLetter`:

```js
/**
 * Same canonical cover-letter upload as uploadCanonicalCoverLetter, but
 * from a zip of the bundle instead of 3+ separate multipart fields —
 * extractZipEntries already produces the same {name, buffer}[] shape, so
 * this is a thin wrapper; uploadCanonicalCoverLetter's own REQUIRED_FILES
 * check (main.tex/info.tex/body.tex must be present) still applies
 * unchanged.
 */
export async function uploadCanonicalCoverLetterZip(userId, zipBuffer) {
  const files = extractZipEntries(zipBuffer);
  return uploadCanonicalCoverLetter(userId, files);
}
```

- [ ] **Step 3: Add the route**

In `server/src/modules/tailor/routes.mjs`, import `uploadCanonicalCoverLetterZip` alongside the existing `uploadCanonicalCoverLetter` import from `./run-cover-letter-tailor.mjs`. Add the route right after the existing `app.post('/cover-letter/upload', ...)` block:

```js
  app.post('/cover-letter/upload-zip', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a .zip of your cover-letter bundle) is required' };
    }
    const buffer = await data.toBuffer();
    const result = await uploadCanonicalCoverLetterZip(request.userId, buffer);
    reply.code(201);
    return result;
  });
```

`MissingBundleFilesError` (thrown by `uploadCanonicalCoverLetter` when `main.tex`/`info.tex`/`body.tex` aren't all present) is already in the 422 `instanceof` chain in `setErrorHandler` — no change needed there. The `InvalidZipError`/`DuplicateFilenameInZipError` additions from Task 2 Step 3 already cover this route too (same shared error classes).

- [ ] **Step 4: Syntax-check**

```bash
cd /workspaces/career-ops/server
node --check src/modules/tailor/run-cover-letter-tailor.mjs
node --check src/modules/tailor/routes.mjs
```
Expected: no output.

- [ ] **Step 5: Live verification**

```bash
cd /tmp/zip-test
cat > main.tex <<'EOF'
\documentclass{article}
\input{info}
\begin{document}
\input{body}
\end{document}
EOF
cat > info.tex <<'EOF'
\newcommand{\recipient}{Hiring Team}
EOF
cat > body.tex <<'EOF'
Dear \recipient,

I am writing to express interest.

Sincerely,
Dev User
EOF
zip -j letter.zip main.tex info.tex body.tex >/dev/null

curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/cover-letter/upload-zip \
  -F "file=@letter.zip" -w "\nstatus: %{http_code}\n"
```
Expected: `status: 201` with `"files":["main.tex","info.tex","body.tex"]` (order may vary).

Also verify the missing-file rejection:
```bash
zip -j letter-incomplete.zip main.tex info.tex >/dev/null
curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/cover-letter/upload-zip \
  -F "file=@letter-incomplete.zip" -w "\nstatus: %{http_code}\n"
```
Expected: `status: 422` mentioning `body.tex` as missing.

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/tailor/run-cover-letter-tailor.mjs server/src/modules/tailor/routes.mjs
git commit -m "Add cover-letter zip upload"
```

---

### Task 5: Cover-letter PDF-as-is upload (backend)

**Files:**
- Modify: `server/src/modules/tailor/run-cover-letter-tailor.mjs`
- Modify: `server/src/modules/tailor/documents-repo.mjs`
- Modify: `server/src/modules/tailor/routes.mjs`

**Interfaces:**
- Consumes: `InvalidPdfError` from `errors.mjs` (Task 1); `readStoredFile`, `saveFile` from `file-storage.mjs` (already imported for `saveFile`, need to add `readStoredFile`).
- Produces: `uploadCanonicalCoverLetterPdf(userId, buffer): Promise<Document>`; modifies `tailorCoverLetterForApplication`'s control flow (early-return, same shape change pattern as `tailorCvForApplication`'s existing `pdf_uploaded` branch) — the response gains `tailored?: boolean` and `reason?: string`, both already optional-typed on the frontend's `CvTailorResult` and about to be added to `CoverLetterTailorResult` in Task 6.

- [ ] **Step 1: Update `documents-repo.mjs`**

In `server/src/modules/tailor/documents-repo.mjs`, find:

```js
const CANONICAL_FORMATS_BY_KIND = { cv: ['latex', 'pdf_uploaded'], cover_letter: ['latex'] };
```

Change to:

```js
const CANONICAL_FORMATS_BY_KIND = { cv: ['latex', 'pdf_uploaded'], cover_letter: ['latex', 'pdf_uploaded'] };
```

Also update the comment directly above it (currently reads "Cover letters have no PDF-as-is equivalent (the per-application info.tex fields always need patching), so they stay 'latex'-only.") — replace that sentence with: "Cover letters now also support a PDF-as-is canonical (format='pdf_uploaded') — same tradeoff as the CV's: no per-application info.tex/body.tex personalization is possible on that path, see run-cover-letter-tailor.mjs's attachUploadedCoverLetterPdf."

- [ ] **Step 2: Add imports and the new upload function to `run-cover-letter-tailor.mjs`**

Add `InvalidPdfError` to imports:
```js
import { ApplicationNotFoundError, InsufficientJdError, InvalidPdfError } from './errors.mjs';
```

Add `readStoredFile` to the existing file-storage import:
```js
import {
  saveDirectoryFiles, readDirectoryFile, copyDirectoryFiles, resolveStoragePath, saveFile, readStoredFile,
} from '../../lib/file-storage.mjs';
```

Add the upload function right after `uploadCanonicalCoverLetterZip` (Task 4):

```js
/**
 * Mirrors run-cv-tailor.mjs's uploadCanonicalCvPdf exactly: a ready-made
 * cover-letter PDF with nothing to personalize, stored as its own canonical
 * shape (format='pdf_uploaded', fileUrl=the PDF, no directory bundle).
 * Attached unchanged to every application (see attachUploadedCoverLetterPdf)
 * — the tradeoff (no per-application info.tex/body.tex patching) is the
 * same one the CV path already makes and the user already understands from
 * that UI.
 */
export async function uploadCanonicalCoverLetterPdf(userId, buffer) {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new InvalidPdfError();
  }
  const docId = randomUUID();
  const storageRelPath = `${userId}/canonical/cover-letter-pdf/${docId}.pdf`;
  await saveFile(storageRelPath, buffer);
  return createDocument(userId, { id: docId, kind: 'cover_letter', format: 'pdf_uploaded', fileUrl: storageRelPath });
}
```

- [ ] **Step 3: Reorder `tailorCoverLetterForApplication` and add the early-return**

Currently the function starts:

```js
export async function tailorCoverLetterForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const canonical = await getCanonicalDocument(userId, 'cover_letter');
  const infoTex = await readDirectoryFile(canonical.fileUrl, 'info.tex');
```

Change the order so the canonical document is fetched before the JD-length check, and add the `pdf_uploaded` early return — matching `tailorCvForApplication`'s exact order (canonical fetched right after the job, short-circuit before ever looking at the JD):

```js
export async function tailorCoverLetterForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const canonical = await getCanonicalDocument(userId, 'cover_letter');
  if (canonical.format === 'pdf_uploaded') {
    return attachUploadedCoverLetterPdf(userId, applicationId, canonical);
  }

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const infoTex = await readDirectoryFile(canonical.fileUrl, 'info.tex');
```

(The rest of the function body — `const bodyTex = ...` onward — is unchanged; only the `getCanonicalDocument` call moved earlier and the JD-length check moved after it.)

- [ ] **Step 4: Add `attachUploadedCoverLetterPdf`**

Add this function at the end of the file, mirroring `run-cv-tailor.mjs`'s `attachUploadedCvPdf`:

```js
/**
 * Mirrors run-cv-tailor.mjs's attachUploadedCvPdf: copies the canonical
 * PDF's bytes into a new per-application document (never points at the
 * canonical file directly) so an application's attached letter never
 * silently changes if the user re-uploads a different canonical PDF later.
 */
async function attachUploadedCoverLetterPdf(userId, applicationId, canonical) {
  const buffer = await readStoredFile(canonical.fileUrl);
  const pdfDocId = randomUUID();
  const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
  await saveFile(storageRelPath, buffer);
  const pdfDocument = await createDocument(userId, {
    id: pdfDocId, applicationId, kind: 'cover_letter', format: 'pdf_uploaded', fileUrl: storageRelPath,
  });

  return {
    document: pdfDocument,
    tailored: false,
    reason: 'canonical cover letter is a ready-made PDF you uploaded as-is — nothing to personalize, attached unchanged',
    infoFieldsPatched: 0,
    bodyPatched: false,
    model: null,
    costUsd: 0,
    compile: { compiled: true, pdfDocument },
  };
}
```

- [ ] **Step 5: Add the route**

In `server/src/modules/tailor/routes.mjs`, import `uploadCanonicalCoverLetterPdf` from `./run-cover-letter-tailor.mjs`. Add the route right after the new `/cover-letter/upload-zip` route from Task 4:

```js
  app.post('/cover-letter/upload-pdf', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a PDF) is required' };
    }
    const buffer = await data.toBuffer();
    const document = await uploadCanonicalCoverLetterPdf(request.userId, buffer);
    reply.code(201);
    return { id: document.id, format: 'pdf_uploaded', createdAt: document.createdAt };
  });
```

- [ ] **Step 6: Fix `GET /cover-letter/canonical` for the `pdf_uploaded` case**

In `routes.mjs`, this route currently unconditionally reads `info.tex`/`body.tex`:

```js
  app.get('/cover-letter/canonical', async (request) => {
    const doc = await getCanonicalDocument(request.userId, 'cover_letter');
    const [infoTex, bodyTex] = await Promise.all([
      readDirectoryFile(doc.fileUrl, 'info.tex'),
      readDirectoryFile(doc.fileUrl, 'body.tex'),
    ]);
    return { id: doc.id, infoTex: infoTex.toString('utf-8'), bodyTex: bodyTex.toString('utf-8'), createdAt: doc.createdAt };
  });
```

Change to (mirrors `/cv/canonical`'s existing `pdf_uploaded` branch immediately above it in the same file):

```js
  app.get('/cover-letter/canonical', async (request) => {
    const doc = await getCanonicalDocument(request.userId, 'cover_letter');
    if (doc.format === 'pdf_uploaded') {
      return { id: doc.id, format: 'pdf_uploaded', createdAt: doc.createdAt };
    }
    const [infoTex, bodyTex] = await Promise.all([
      readDirectoryFile(doc.fileUrl, 'info.tex'),
      readDirectoryFile(doc.fileUrl, 'body.tex'),
    ]);
    return { id: doc.id, format: 'latex', infoTex: infoTex.toString('utf-8'), bodyTex: bodyTex.toString('utf-8'), createdAt: doc.createdAt };
  });
```

(Note the added `format: 'latex'` in the non-PDF branch's return, so the frontend can discriminate the union the same way it already does for `/cv/canonical`.)

- [ ] **Step 7: Syntax-check**

```bash
cd /workspaces/career-ops/server
node --check src/modules/tailor/run-cover-letter-tailor.mjs
node --check src/modules/tailor/documents-repo.mjs
node --check src/modules/tailor/routes.mjs
```
Expected: no output.

- [ ] **Step 8: Live verification**

```bash
cd /tmp/zip-test
printf '%%PDF-1.4\n%%fake pdf for testing\n' > letter.pdf

curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/cover-letter/upload-pdf \
  -F "file=@letter.pdf" -w "\nstatus: %{http_code}\n"
```
Expected: `status: 201` with `"format":"pdf_uploaded"`.

```bash
curl -s -b /tmp/dev-session.txt http://localhost:3000/tailor/cover-letter/canonical -w "\nstatus: %{http_code}\n"
```
Expected: `status: 200` with `"format":"pdf_uploaded"` (no `infoTex`/`bodyTex` keys).

```bash
curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/$APP_ID/cover-letter -w "\nstatus: %{http_code}\n"
```
(reuse `$APP_ID` from Task 3 Step 5) — Expected: `status: 200` with `"tailored":false` and a `"reason"` mentioning "attached unchanged", and `compile.compiled: true` (a copy, not a real LaTeX compile, so no engine needed for this path — should always succeed).

Now re-upload a `.tex` bundle (Task 4's `letter.zip`) to confirm switching back to the tailorable path still works and `/cover-letter/canonical` reverts to the `latex` shape:
```bash
curl -s -b /tmp/dev-session.txt -X POST http://localhost:3000/tailor/cover-letter/upload-zip -F "file=@letter.zip" -o /dev/null -w "upload: %{http_code}\n"
curl -s -b /tmp/dev-session.txt http://localhost:3000/tailor/cover-letter/canonical -w "\nstatus: %{http_code}\n"
```
Expected: `"format":"latex"` with `infoTex`/`bodyTex` populated (most-recent-upload-wins, same pattern as the CV).

- [ ] **Step 9: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/tailor/run-cover-letter-tailor.mjs server/src/modules/tailor/documents-repo.mjs server/src/modules/tailor/routes.mjs
git commit -m "Add cover-letter PDF-as-is upload path, mirroring the CV's"
```

---

### Task 6: Frontend types and query functions

**Files:**
- Modify: `swipe-web/src/lib/queries.ts`

**Interfaces:**
- Consumes: the 3 new backend routes from Tasks 2/4/5 (`/tailor/cv/upload-zip`, `/tailor/cover-letter/upload-zip`, `/tailor/cover-letter/upload-pdf`) and the updated `/tailor/cover-letter/canonical` shape from Task 5.
- Produces: `uploadCanonicalCvZip(file: File): Promise<CanonicalCvInfo>`, `uploadCanonicalCoverLetterZip(file: File): Promise<CanonicalCoverLetterInfo>`, `uploadCanonicalCoverLetterPdf(file: File): Promise<CanonicalCoverLetterPdfInfo>` — Task 7 (SettingsPage) calls these by these exact names. `CoverLetterTailorResult` gains `tailored?: boolean; reason?: string;` and `fetchCanonicalCoverLetter`'s return type becomes a discriminated union — Task 8 (TrackerPage) depends on both.

- [ ] **Step 1: Add `CanonicalCoverLetterPdfInfo` type**

Right after the existing `CanonicalCvPdfInfo` interface in `queries.ts`, add:

```ts
// Mirrors CanonicalCvPdfInfo — the cover letter's own PDF-as-is path
// (server/README.md's modules/tailor, attachUploadedCoverLetterPdf).
export interface CanonicalCoverLetterPdfInfo {
  id: string;
  format: 'pdf_uploaded';
  createdAt: string;
}
```

- [ ] **Step 2: Update `CoverLetterTailorResult`**

Change:
```ts
export interface CoverLetterTailorResult {
  document: { id: string; fileUrl: string };
  infoFieldsPatched: number;
  bodyPatched: boolean;
  model?: string;
  costUsd?: number | null;
  compile: CompileResult;
}
```
to:
```ts
export interface CoverLetterTailorResult {
  document: { id: string; fileUrl: string };
  // false only for a PDF-as-is canonical cover letter (mirrors
  // CvTailorResult's own tailored/reason fields) — every field below is
  // meaningless in that case (no LLM call was made, nothing was patched).
  tailored?: boolean;
  reason?: string;
  infoFieldsPatched: number;
  bodyPatched: boolean;
  model?: string;
  costUsd?: number | null;
  compile: CompileResult;
}
```

- [ ] **Step 3: Add `CanonicalCoverLetterDetail` union type and update `fetchCanonicalCoverLetter`**

Change:
```ts
export function fetchCanonicalCoverLetter(): Promise<{ id: string; infoTex: string; bodyTex: string; createdAt: string }> {
  return apiFetch('/tailor/cover-letter/canonical');
}
```
to:
```ts
export type CanonicalCoverLetterDetail =
  | { id: string; format: 'latex'; infoTex: string; bodyTex: string; createdAt: string }
  | { id: string; format: 'pdf_uploaded'; createdAt: string };

export function fetchCanonicalCoverLetter(): Promise<CanonicalCoverLetterDetail> {
  return apiFetch('/tailor/cover-letter/canonical');
}
```

- [ ] **Step 4: Add the 3 new upload functions**

Right after the existing `uploadCanonicalCoverLetter` function, add:

```ts
export function uploadCanonicalCvZip(file: File): Promise<CanonicalCvInfo> {
  const form = new FormData();
  form.set('file', file);
  return uploadFormData<CanonicalCvInfo>('/tailor/cv/upload-zip', form);
}

export function uploadCanonicalCoverLetterZip(file: File): Promise<CanonicalCoverLetterInfo> {
  const form = new FormData();
  form.set('file', file);
  return uploadFormData<CanonicalCoverLetterInfo>('/tailor/cover-letter/upload-zip', form);
}

export function uploadCanonicalCoverLetterPdf(file: File): Promise<CanonicalCoverLetterPdfInfo> {
  const form = new FormData();
  form.set('file', file);
  return uploadFormData<CanonicalCoverLetterPdfInfo>('/tailor/cover-letter/upload-pdf', form);
}
```

(`CanonicalCvInfo` and `CanonicalCoverLetterInfo` are the existing response types — the zip routes return the same shape as their non-zip counterparts, per Tasks 2 and 4, just with an extra `assetCount`/nothing-new field respectively, which TypeScript's structural typing accepts without changes since extra runtime fields don't need to be declared.)

- [ ] **Step 5: Type-check**

```bash
cd /workspaces/career-ops/swipe-web && npx tsc -b
```
Expected: no errors. (This will actually fail at this point in the plan, because Task 8 hasn't yet updated `TrackerPage.tsx`'s `openDiff` to handle the new `CanonicalCoverLetterDetail` union — `canonical.infoTex` on a value typed as the union will error "Property 'infoTex' does not exist on type ... pdf_uploaded". That's expected and gets fixed in Task 8; don't treat this failure as a Task 6 regression, but do read the exact error to confirm it's that one line and not something else.)

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add swipe-web/src/lib/queries.ts
git commit -m "Add frontend types and query functions for zip/PDF cover-letter uploads"
```

---

### Task 7: SettingsPage.tsx — upload UI

**Files:**
- Modify: `swipe-web/src/pages/SettingsPage.tsx`

**Interfaces:**
- Consumes: `uploadCanonicalCvZip`, `uploadCanonicalCoverLetterZip`, `uploadCanonicalCoverLetterPdf` from Task 6.

- [ ] **Step 1: Import the new query functions**

In the import block at the top of `SettingsPage.tsx`, add the three new functions to the existing `from '../lib/queries'` import:

```ts
import {
  createSearchProfile,
  deleteSearchProfile,
  fetchMe,
  fetchSearchProfiles,
  updateMe,
  updateSearchProfile,
  uploadCanonicalCv,
  uploadCanonicalCvPdf,
  uploadCanonicalCvZip,
  uploadCanonicalCoverLetter,
  uploadCanonicalCoverLetterZip,
  uploadCanonicalCoverLetterPdf,
  fetchApplicantProfile,
  updateApplicantProfile,
  fetchLlmCredentials,
  saveLlmCredential,
  deleteLlmCredential,
  type LlmCredentialSummary,
} from '../lib/queries';
```

- [ ] **Step 2: Add state and handlers to `DocumentsSection`**

In the `DocumentsSection` function, right after the existing `cvPdfInputRef` declaration, add:

```tsx
  const [cvZipInfo, setCvZipInfo] = useState<{ family: string; slotCount: number; assetCount: number } | null>(null);
  const [cvZipError, setCvZipError] = useState<string | null>(null);
  const [cvZipUploading, setCvZipUploading] = useState(false);
  const cvZipInputRef = useRef<HTMLInputElement>(null);
```

Right after the existing `bodyInputRef` declaration, add:

```tsx
  const [letterZipInfo, setLetterZipInfo] = useState<{ files: string[] } | null>(null);
  const [letterZipError, setLetterZipError] = useState<string | null>(null);
  const [letterZipUploading, setLetterZipUploading] = useState(false);
  const letterZipInputRef = useRef<HTMLInputElement>(null);

  const [letterPdfInfo, setLetterPdfInfo] = useState<{ createdAt: string } | null>(null);
  const [letterPdfError, setLetterPdfError] = useState<string | null>(null);
  const [letterPdfUploading, setLetterPdfUploading] = useState(false);
  const letterPdfInputRef = useRef<HTMLInputElement>(null);
```

Right after the existing `handleCvPdfUpload` function, add:

```tsx
  async function handleCvZipUpload() {
    const file = cvZipInputRef.current?.files?.[0];
    if (!file) return;
    setCvZipUploading(true);
    setCvZipError(null);
    try {
      const result = await uploadCanonicalCvZip(file);
      setCvZipInfo({ family: result.family, slotCount: result.slotCount, assetCount: result.assetCount });
      setCvInfo(null); // this upload is now the canonical CV
      setCvPdfInfo(null);
    } catch (err) {
      setCvZipError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setCvZipUploading(false);
    }
  }
```

Right after the existing `handleLetterUpload` function, add:

```tsx
  async function handleLetterZipUpload() {
    const file = letterZipInputRef.current?.files?.[0];
    if (!file) return;
    setLetterZipUploading(true);
    setLetterZipError(null);
    try {
      const result = await uploadCanonicalCoverLetterZip(file);
      setLetterZipInfo({ files: result.files });
      setLetterInfo(null);
      setLetterPdfInfo(null);
    } catch (err) {
      setLetterZipError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setLetterZipUploading(false);
    }
  }

  async function handleLetterPdfUpload() {
    const file = letterPdfInputRef.current?.files?.[0];
    if (!file) return;
    setLetterPdfUploading(true);
    setLetterPdfError(null);
    try {
      const result = await uploadCanonicalCoverLetterPdf(file);
      setLetterPdfInfo({ createdAt: result.createdAt });
      setLetterInfo(null);
      setLetterZipInfo(null);
    } catch (err) {
      setLetterPdfError(err instanceof ApiError ? err.message : 'Errore imprevisto');
    } finally {
      setLetterPdfUploading(false);
    }
  }
```

Note: `result.assetCount` requires `CanonicalCvInfo` (Task 6) to actually declare `assetCount` — check Task 6 Step 1's note about extra runtime fields; TypeScript needs the field *declared* to read it (not just tolerate it at assignment). Go back to `queries.ts` and add `assetCount?: number;` to the `CanonicalCvInfo` interface as part of this step (it's optional since the plain `/cv/upload` route never returns it):

```ts
export interface CanonicalCvInfo {
  id: string;
  family: string;
  slotCount: number;
  assetCount?: number;
  createdAt: string;
}
```

- [ ] **Step 3: Add the JSX**

Right after the existing `<div className="documents-upload">` block for "Oppure: CV già pronto (PDF)" (before the cover-letter `<div>`), add:

```tsx
      <div className="documents-upload">
        <strong>Oppure: progetto CV completo (.zip)</strong>
        <p className="settings-hint">
          Uno zip con il tuo .tex e gli asset che usa (immagini, .cls, font). Deve contenere
          esattamente un file .tex; tutto il resto viene copiato accanto ad esso ad ogni
          candidatura, così i riferimenti relativi funzionano in compilazione.
        </p>
        <input type="file" accept=".zip" ref={cvZipInputRef} />
        <button type="button" className="link-btn" disabled={cvZipUploading} onClick={handleCvZipUpload}>
          {cvZipUploading ? 'Carico…' : 'Carica zip'}
        </button>
        {cvZipInfo && (
          <p className="saved-note">
            Caricato ✓ — layout {cvZipInfo.family}, {cvZipInfo.slotCount} sezioni modificabili, {cvZipInfo.assetCount} asset
          </p>
        )}
        {cvZipError && <p className="tailor-error">{cvZipError}</p>}
      </div>
```

Right after the existing cover-letter 3-file `<div className="documents-upload">` block, add:

```tsx
      <div className="documents-upload">
        <strong>Oppure: progetto cover letter completo (.zip)</strong>
        <p className="settings-hint">
          Uno zip con main.tex, info.tex, body.tex e qualsiasi asset (es. una firma). Stesso
          risultato dei tre file separati sopra, in un unico upload.
        </p>
        <input type="file" accept=".zip" ref={letterZipInputRef} />
        <button type="button" className="link-btn" disabled={letterZipUploading} onClick={handleLetterZipUpload}>
          {letterZipUploading ? 'Carico…' : 'Carica zip'}
        </button>
        {letterZipInfo && <p className="saved-note">Caricato ✓ — {letterZipInfo.files.join(', ')}</p>}
        {letterZipError && <p className="tailor-error">{letterZipError}</p>}
      </div>

      <div className="documents-upload">
        <strong>Oppure: cover letter già pronta (PDF)</strong>
        <p className="settings-hint">
          Nessuna personalizzazione per candidatura possibile su un PDF — verrà allegato così
          com'è ad ogni candidatura. Sostituisce il bundle sopra come documento canonico (vale
          l'ultimo caricato).
        </p>
        <input type="file" accept="application/pdf" ref={letterPdfInputRef} />
        <button type="button" className="link-btn" disabled={letterPdfUploading} onClick={handleLetterPdfUpload}>
          {letterPdfUploading ? 'Carico…' : 'Carica PDF'}
        </button>
        {letterPdfInfo && <p className="saved-note">Caricato ✓ — usato così com'è, nessuna personalizzazione</p>}
        {letterPdfError && <p className="tailor-error">{letterPdfError}</p>}
      </div>
```

- [ ] **Step 4: Type-check and build**

```bash
cd /workspaces/career-ops/swipe-web && npm run build
```
Expected: same pre-existing `tsc -b` error from Task 6 Step 5 (the `TrackerPage.tsx` union-narrowing one — not yet fixed, that's Task 8), and otherwise no new errors from `SettingsPage.tsx`. If there are other new errors, fix them before proceeding (missing import, typo, etc.).

- [ ] **Step 5: Manual UI check**

The dev server (`npm run dev` in `swipe-web/`) picks this up automatically via Vite HMR. Reload Impostazioni in a browser (or re-drive with Playwright, same pattern as the earlier exploratory session: `chromium.launch`, log in as `dev@career-ops.local`/`localdev12345`, navigate to Impostazioni, screenshot). Confirm the 3 new upload blocks render with their file inputs and buttons, and that uploading `/tmp/zip-test/cv-real.zip`, `/tmp/zip-test/letter.zip`, and `/tmp/zip-test/letter.pdf` (from Tasks 2/4/5's curl fixtures) each show a "Caricato ✓" note with no console errors.

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add swipe-web/src/pages/SettingsPage.tsx swipe-web/src/lib/queries.ts
git commit -m "Add zip/PDF upload UI for CV and cover letter in Settings"
```

---

### Task 8: TrackerPage.tsx — cover-letter PDF diff guard and tailored/reason passthrough

**Files:**
- Modify: `swipe-web/src/pages/TrackerPage.tsx`

**Interfaces:**
- Consumes: `CanonicalCoverLetterDetail` union and `CoverLetterTailorResult.tailored`/`.reason` from Task 6.

- [ ] **Step 1: Fix `runTailor`'s result mapping to include `tailored`/`reason` for cover letters too**

Find:
```tsx
      const result = kind === 'cv'
        ? await tailorCvForApplication(applicationId)
        : await tailorCoverLetterForApplication(applicationId);
      const cvResult = kind === 'cv' ? (result as Awaited<ReturnType<typeof tailorCvForApplication>>) : null;
      setTailorResults((current) => ({
        ...current,
        [key]: {
          kind,
          compile: result.compile,
          documentId: result.document.id,
          content: cvResult?.document.content,
          droppedSlots: cvResult?.droppedSlots,
          tailored: cvResult?.tailored,
          reason: cvResult?.reason,
        },
      }));
```

Change the last two fields to read off `result` directly (both `CvTailorResult` and `CoverLetterTailorResult` now declare `tailored?`/`reason?`, per Task 6):
```tsx
      const result = kind === 'cv'
        ? await tailorCvForApplication(applicationId)
        : await tailorCoverLetterForApplication(applicationId);
      const cvResult = kind === 'cv' ? (result as Awaited<ReturnType<typeof tailorCvForApplication>>) : null;
      setTailorResults((current) => ({
        ...current,
        [key]: {
          kind,
          compile: result.compile,
          documentId: result.document.id,
          content: cvResult?.document.content,
          droppedSlots: cvResult?.droppedSlots,
          tailored: result.tailored,
          reason: result.reason,
        },
      }));
```

- [ ] **Step 2: Guard `openDiff`'s cover-letter branch against a `pdf_uploaded` canonical**

Find:
```tsx
      } else {
        const [canonical, tailoredInfo, tailoredBody] = await Promise.all([
          fetchCanonicalCoverLetter(),
          fetchBundleFile(applicationId, result.documentId, 'info.tex'),
          fetchBundleFile(applicationId, result.documentId, 'body.tex'),
        ]);
        setDiff({
          title: `Cover letter — ${company}`,
          sections: [
            { label: 'info.tex', oldText: canonical.infoTex, newText: tailoredInfo },
            { label: 'body.tex', oldText: canonical.bodyTex, newText: tailoredBody },
          ],
        });
      }
```

Change to (same defensive shape as the existing CV branch just above it in the same function):
```tsx
      } else {
        const canonical = await fetchCanonicalCoverLetter();
        if (canonical.format === 'pdf_uploaded') {
          // Same defensive case as the CV branch above — the diff button is
          // hidden for a tailored:false result, so this shouldn't normally
          // be reachable, but stay honest rather than crash on missing
          // infoTex/bodyTex if it ever is.
          setTailorErrors((current) => ({ ...current, [key]: 'Cover letter canonica è un PDF caricato così com\'è — nessun testo da confrontare' }));
          return;
        }
        const [tailoredInfo, tailoredBody] = await Promise.all([
          fetchBundleFile(applicationId, result.documentId, 'info.tex'),
          fetchBundleFile(applicationId, result.documentId, 'body.tex'),
        ]);
        setDiff({
          title: `Cover letter — ${company}`,
          sections: [
            { label: 'info.tex', oldText: canonical.infoTex, newText: tailoredInfo },
            { label: 'body.tex', oldText: canonical.bodyTex, newText: tailoredBody },
          ],
        });
      }
```

- [ ] **Step 3: Type-check and build**

```bash
cd /workspaces/career-ops/swipe-web && npm run build
```
Expected: clean build, no errors (this resolves the expected failure noted in Task 6 Step 5 and Task 7 Step 4).

- [ ] **Step 4: Manual UI verification of the full loop**

Using the Playwright pattern from the exploratory testing session (log in as the dev user, navigate to Tracker): with the cover-letter canonical currently set to the PDF you uploaded in Task 7 Step 5, click "Tailor Cover letter" on a tracked application and confirm the card shows "📎 PDF usato così com'è" (the existing generic `result.tailored === false` branch, now correctly populated for cover letters) instead of a "Vedi differenze" button. Then re-upload the `.tex` zip bundle in Settings, tailor again, and confirm "Vedi differenze" now opens a working diff (both `info.tex` and `body.tex` sections render, matching the existing CV diff behavior).

- [ ] **Step 5: Commit**

```bash
cd /workspaces/career-ops
git add swipe-web/src/pages/TrackerPage.tsx
git commit -m "Wire cover-letter PDF-as-is result through Tracker (diff guard + tailored/reason passthrough)"
```

---

## Self-Review Notes

- **Spec coverage:** "upload zip for CV and cover letter" → Tasks 2, 4. "upload PDF for both documents" → CV already had it; cover letter → Task 5. Compile-time asset support (the "Full project with assets" answer) → Task 3. Frontend wiring for all of the above → Tasks 6–8.
- **No placeholders:** every step above has literal code, not a description of code.
- **Type/name consistency check:** `uploadCanonicalCvZip`/`uploadCanonicalCoverLetterZip`/`uploadCanonicalCoverLetterPdf` are named identically in the backend export (Tasks 2/4/5), the `queries.ts` wrapper (Task 6), and the `SettingsPage.tsx` call sites (Task 7). `CanonicalCoverLetterDetail`'s `format` discriminant (`'latex' | 'pdf_uploaded'`) matches what Task 5's route actually returns. `result.tailored`/`result.reason` in Task 8 match the fields Task 6 added to `CoverLetterTailorResult` and Task 5 actually populates in `attachUploadedCoverLetterPdf`.
