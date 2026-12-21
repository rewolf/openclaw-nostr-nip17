import { realpath } from "node:fs/promises";
import path from "node:path";

export const SOURCE_ROOTS_SETTING = "canvas.sourceRoots";

/** Is `child` the same as, or inside, `root`? Both must already be resolved absolute paths. */
export function isInside(root: string, child: string): boolean {
  const relative = path.relative(root, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** `realpath` a configured root; a root that does not exist (yet) cannot contain anything, so it is dropped. */
async function resolveRoot(root: string): Promise<string | undefined> {
  try {
    return await realpath(root);
  } catch {
    return undefined;
  }
}

/**
 * Enforce `canvas.sourceRoots`: `resolvedSourcePath` (already `realpath`'d by the caller, so a symlink
 * cannot point outside) must lie inside one of the roots, which are `realpath`'d here for the same reason.
 * `roots === undefined` means the restriction is off. An empty list allows no `sourcePath` at all.
 *
 * The error names the configured roots but never `resolvedSourcePath`: for an out-of-root file that is the
 * symlink target, and echoing it would let the caller probe the host file system. The caller already
 * prefixes the path the agent supplied.
 */
export async function assertInsideSourceRoots(
  resolvedSourcePath: string,
  roots: readonly string[] | undefined,
): Promise<void> {
  if (roots === undefined) return;
  const resolvedRoots = (await Promise.all(roots.map(resolveRoot))).filter((root): root is string => root !== undefined);
  if (resolvedRoots.some((root) => isInside(root, resolvedSourcePath))) return;
  throw new Error(
    `the file is outside the allowed ${SOURCE_ROOTS_SETTING} (${roots.length ? roots.join(", ") : "none configured"}). ` +
      `Put the canvas under one of those directories, or ask the operator to add its directory to ${SOURCE_ROOTS_SETTING}`,
  );
}
