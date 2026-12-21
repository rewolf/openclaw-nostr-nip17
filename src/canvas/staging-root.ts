import { lstat, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** The slice of `process` this module needs; injectable so tests do not need root or a Windows host. */
export interface StagingPlatform {
  /** Absent on Windows; owner/mode checks are skipped when it is. */
  getuid?: () => number;
}

const DEFAULT_STAGING_DIR_NAME = "openclaw-nostr-nip17-canvas";

/**
 * Default staging root. Per-user (`…-<uid>`) so a predictable shared `/tmp` name cannot be
 * pre-created by another local user; Windows has no uid and its tmpdir is already per-user.
 */
export function defaultStagingDir(platform: StagingPlatform = process): string {
  const uid = platform.getuid?.();
  const name = uid === undefined ? DEFAULT_STAGING_DIR_NAME : `${DEFAULT_STAGING_DIR_NAME}-${uid}`;
  return path.join(os.tmpdir(), name);
}

function reject(root: string, problem: string, fix: string): Error {
  return new Error(
    `Canvas staging directory ${root} is not safe to use: ${problem}. ` +
      `${fix}, or point canvas.stagingDir at a directory only the plugin's user can access.`,
  );
}

/**
 * Create the staging root (owner-only) and verify it is safe: a real directory, not a symlink,
 * owned by the current user, with no group/other permission bits. `mkdir({ mode })` does not
 * tighten a directory that already exists, so another local user who pre-created the path could
 * otherwise swap staged source between `mkdtemp` and the bundler's read (content injection).
 *
 * The owner and mode checks are skipped when `getuid` is unavailable (Windows).
 */
export async function ensureStagingRoot(root: string, platform: StagingPlatform = process): Promise<void> {
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
  } catch (err) {
    // A non-directory (file, dangling symlink) already sits there: report it via the checks below.
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }

  // lstat (not stat): a symlink at the root must be rejected, not followed.
  const info = await lstat(root);
  if (info.isSymbolicLink()) {
    throw reject(root, "it is a symlink", `Remove the symlink (rm ${root})`);
  }
  if (!info.isDirectory()) {
    throw reject(root, "it is not a directory", `Remove it (rm ${root})`);
  }

  const uid = platform.getuid?.();
  if (uid === undefined) return;
  if (info.uid !== uid) {
    throw reject(root, `it is owned by uid ${info.uid}, not the current uid ${uid}`, `Remove it or choose another directory`);
  }
  if ((info.mode & 0o077) !== 0) {
    const mode = (info.mode & 0o777).toString(8).padStart(3, "0");
    throw reject(root, `its mode ${mode} allows group/other access`, `Run chmod 700 ${root}`);
  }
}
