/**
 * Detects and strips a genuinely blank trailing page (or pages) from a
 * compiled PDF, in place. Found live (D19 continuation, server/DECISIONS.md):
 * a tailored CV's text can overflow onto an extra page that renders fully
 * blank -- distinct from the cover letter's own "page 2 too short" problem
 * (guarded separately by check-letter-length.mjs's length gate + retry loop
 * in run-cover-letter-tailor.mjs), and distinct from a real short-but-
 * nonblank final page, which is left untouched. Only ever trims the rendered
 * PDF -- never touches the .tex source, so D8's "never touch the user's own
 * layout" rule stays intact.
 *
 * Requires pdfinfo + pdftotext (poppler-utils) and mutool (MuPDF), both
 * already assumed present in this environment (poppler-utils per
 * check-letter-length.mjs). A missing tool just skips the strip silently --
 * a nice-to-have safety net, not a pipeline-blocking dependency.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, rm } from 'node:fs/promises';

const execFileAsync = promisify(execFile);

const BLANK_PAGE_CHAR_THRESHOLD = 10; // near-zero non-whitespace chars = genuinely blank, not just a short page
const MAX_STRIPPED_PAGES = 3; // defensive cap against a pathological document -- not expected to ever hit in practice

/**
 * @param {string} pdfPath - absolute path to the compiled PDF, edited in place
 * @returns {Promise<{stripped: boolean, removedPages: number, pageCount: number|null}>}
 */
export async function stripTrailingBlankPages(pdfPath) {
  let removedPages = 0;
  let pageCount = await getPageCount(pdfPath);
  if (pageCount === null) return { stripped: false, removedPages: 0, pageCount: null };

  while (pageCount > 1 && removedPages < MAX_STRIPPED_PAGES) {
    const chars = await getPageChars(pdfPath, pageCount);
    if (chars === null || chars > BLANK_PAGE_CHAR_THRESHOLD) break;

    const cleanedPath = `${pdfPath}.clean.pdf`;
    try {
      await execFileAsync('mutool', ['clean', pdfPath, cleanedPath, `1-${pageCount - 1}`]);
    } catch {
      break; // mutool missing or failed -- leave the PDF as-is, don't block tailoring on a nice-to-have
    }
    await copyFile(cleanedPath, pdfPath);
    await rm(cleanedPath, { force: true });
    removedPages += 1;
    pageCount -= 1;
  }

  return { stripped: removedPages > 0, removedPages, pageCount };
}

async function getPageCount(pdfPath) {
  try {
    const { stdout } = await execFileAsync('pdfinfo', [pdfPath]);
    const match = stdout.match(/Pages:\s+(\d+)/);
    return match ? parseInt(match[1], 10) : null;
  } catch {
    return null;
  }
}

async function getPageChars(pdfPath, pageNum) {
  try {
    const { stdout } = await execFileAsync('pdftotext', ['-f', String(pageNum), '-l', String(pageNum), pdfPath, '-']);
    return stdout.replace(/\s+/g, '').length;
  } catch {
    return null;
  }
}
