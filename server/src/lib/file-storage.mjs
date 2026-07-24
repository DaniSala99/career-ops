import { mkdir, writeFile, readFile, readdir, copyFile } from 'fs/promises';
import { resolve, dirname, join, relative, isAbsolute, basename } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Local-disk storage for rendered/uploaded documents (Fase 6, D7 in
// DECISIONS.md). Deliberately the simplest thing that works for the
// single-VPS deployment model this roadmap targets (Fase 9, hosting still
// undecided) — documents.fileUrl stores a relative path under this root, not
// a public URL, so swapping to S3/R2 later only means changing
// saveFile/readStoredFile's implementation, not the callers or the schema.
export const STORAGE_ROOT = resolve(__dirname, '..', '..', 'storage');

/**
 * Resolves a relative storage path and guards against escaping STORAGE_ROOT
 * (same containment-check pattern as generate-pdf.mjs's path-traversal guard
 * for output paths) — a documentId-derived path never contains "..", but a
 * future caller passing untrusted input must not be able to write/read
 * outside the storage root. Exported (not just used internally) so callers
 * that need a real absolute path — e.g. run-cv-tailor.mjs handing a .tex path
 * to generate-latex.mjs's compileLatexFile — can resolve one safely instead
 * of reimplementing the containment check.
 */
export function resolveStoragePath(relPath) {
  const abs = resolve(STORAGE_ROOT, relPath);
  const rel = relative(STORAGE_ROOT, abs);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`refusing to access storage path outside STORAGE_ROOT: ${relPath}`);
  }
  return abs;
}

/**
 * @param {string} relPath - e.g. `${userId}/${applicationId}/${documentId}.pdf`
 * @param {Buffer} buffer
 * @returns {Promise<string>} the same relPath, for storing in documents.fileUrl
 */
export async function saveFile(relPath, buffer) {
  const abs = resolveStoragePath(relPath);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buffer);
  return relPath;
}

/** @param {string} relPath @returns {Promise<Buffer>} */
export async function readStoredFile(relPath) {
  return readFile(resolveStoragePath(relPath));
}

/**
 * Writes multiple files into one storage directory — the cover-letter
 * bundle's shape (main.tex + info.tex + body.tex + optional assets like
 * sig.png), which doesn't fit a single documents.content text column the way
 * a single-file CV .tex does.
 *
 * @param {string} relDirPath - e.g. `${userId}/canonical/cover-letter/${docId}`
 * @param {Array<{name: string, buffer: Buffer}>} files
 * @returns {Promise<string>} the same relDirPath, for storing in documents.fileUrl
 */
export async function saveDirectoryFiles(relDirPath, files) {
  const absDir = resolveStoragePath(relDirPath);
  await mkdir(absDir, { recursive: true });
  for (const { name, buffer } of files) {
    // basename() strips any path segments a crafted filename might carry —
    // every file lands directly inside absDir, never in a subdirectory or
    // outside it.
    await writeFile(join(absDir, basename(name)), buffer);
  }
  return relDirPath;
}

/** @param {string} relDirPath @param {string} filename @returns {Promise<Buffer>} */
export async function readDirectoryFile(relDirPath, filename) {
  const absDir = resolveStoragePath(relDirPath);
  return readFile(join(absDir, basename(filename)));
}

/** @param {string} relDirPath @returns {Promise<string[]>} filenames present in the directory */
export async function listDirectoryFiles(relDirPath) {
  const absDir = resolveStoragePath(relDirPath);
  return readdir(absDir);
}

/**
 * Copies every file from one storage directory into another, except the
 * names listed in `except` — used when tailoring a cover-letter bundle
 * in place: info.tex/body.tex get patched content, but main.tex and any
 * other sibling asset (a signature image, e.g.) must be copied unchanged
 * into the new per-application output directory so it compiles standalone
 * (same behavior as patch-letter-content.mjs's own asset-copying, ported
 * here since that script's `main()` isn't safely importable — see
 * run-cover-letter-tailor.mjs).
 *
 * @param {string} fromRelDir @param {string} toRelDir @param {string[]} [except]
 * @returns {Promise<string[]>} the filenames actually copied
 */
export async function copyDirectoryFiles(fromRelDir, toRelDir, except = []) {
  const fromAbs = resolveStoragePath(fromRelDir);
  const toAbs = resolveStoragePath(toRelDir);
  await mkdir(toAbs, { recursive: true });
  const entries = await readdir(fromAbs);
  const copied = [];
  for (const entry of entries) {
    if (except.includes(entry)) continue;
    await copyFile(join(fromAbs, entry), join(toAbs, entry));
    copied.push(entry);
  }
  return copied;
}
