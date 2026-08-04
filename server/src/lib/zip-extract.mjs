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

// Guards against a zip-bomb upload: a small compressed file that declares a
// wildly disproportionate uncompressed size, which would otherwise make
// entry.getData() allocate an enormous buffer in this single-process
// server. 50 MB is generous for a LaTeX project + a few images, tiny next
// to a real bomb (which typically claims GBs from a KB-sized file).
const MAX_TOTAL_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_ENTRIES = 200;

export class ZipTooLargeError extends Error {
  constructor(reason) {
    super(`zip upload rejected: ${reason}`);
    this.name = 'ZipTooLargeError';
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
  let totalUncompressed = 0;
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    if (isJunkEntry(entry.entryName)) continue;
    const name = basename(entry.entryName);
    if (!name) continue; // defensive — a stray entry with no basename
    if (seen.has(name) && seen.get(name) !== entry.entryName) {
      throw new DuplicateFilenameInZipError(name);
    }
    seen.set(name, entry.entryName);

    // Check declared uncompressed size BEFORE calling getData(), which is
    // what actually allocates the buffer — a zip bomb declares a huge
    // header.size from a tiny compressed payload.
    if (files.length >= MAX_ENTRIES) {
      throw new ZipTooLargeError(`more than ${MAX_ENTRIES} entries`);
    }
    totalUncompressed += entry.header.size;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new ZipTooLargeError(`uncompressed content exceeds ${MAX_TOTAL_UNCOMPRESSED_BYTES / (1024 * 1024)} MB`);
    }

    files.push({ name, buffer: entry.getData() });
  }
  return files;
}
