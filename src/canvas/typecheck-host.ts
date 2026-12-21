import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type * as TS from "typescript";

/** A host directory that may be read during typecheck, and the label that replaces it in diagnostics. */
export interface HostPathLabel {
  dir: string;
  label: string;
}

/** Directory of the installed `@types/react` (a runtime dependency). */
export function reactTypesDir(): string {
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve("@types/react/package.json"));
}

/** Find `<ancestor>/node_modules/<name>` starting at `fromDir`, the way Node would. */
function findPackageDir(fromDir: string, name: string): string | undefined {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (existsSync(candidate)) return realpathSync(candidate);
    if (path.dirname(dir) === dir) return undefined;
  }
}

const isDeclarationOrManifest = (file: string) => /\.d\.ts$/.test(file) || path.basename(file) === "package.json";
const isTypeScriptLibFile = (file: string) => /^lib\..*\.d\.ts$/.test(path.basename(file));

/** Trees the typecheck may read, with a per-tree filter on which files inside them are served. */
interface ReadRoot extends HostPathLabel {
  accepts: (file: string) => boolean;
}

export interface ConfinedLayout {
  stageDir: string;
  /** Exact files served from the staging directory (entry, `sdk.d.ts`, tsconfig). */
  stageFiles: readonly string[];
  readRoots: readonly ReadRoot[];
}

/** Layout for one compile: the staged files plus React types (and `csstype`) and TypeScript's own `lib.*.d.ts`. */
export function buildConfinedLayout(
  ts: typeof TS,
  params: { stageDir: string; stageFiles: readonly string[]; options: TS.CompilerOptions },
): ConfinedLayout {
  const reactDir = realpathSync(reactTypesDir());
  const csstypeDir = findPackageDir(reactDir, "csstype");
  const tsLibDir = realpathSync(path.dirname(ts.getDefaultLibFilePath(params.options)));
  const readRoots: ReadRoot[] = [
    { dir: reactDir, label: "<react-types>", accepts: isDeclarationOrManifest },
    ...(csstypeDir ? [{ dir: csstypeDir, label: "<csstype>", accepts: isDeclarationOrManifest }] : []),
    { dir: tsLibDir, label: "<typescript-lib>", accepts: isTypeScriptLibFile },
  ];
  return {
    stageDir: path.resolve(params.stageDir),
    stageFiles: params.stageFiles.map((file) => path.resolve(file)),
    readRoots,
  };
}

const isInside = (dir: string, target: string) => {
  const relative = path.relative(dir, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/** Is `file` one of the few files the typecheck may see? Everything else is "not found". */
export function servesFile(layout: ConfinedLayout, file: string): boolean {
  const resolved = path.resolve(file);
  if (layout.stageFiles.includes(resolved)) return true;
  return layout.readRoots.some((root) => isInside(root.dir, resolved) && root.accepts(resolved));
}

/**
 * Is `dir` reportable as existing? True for the staging dir, the read roots and their contents, and the
 * ancestors of the read roots (module resolution probes `…/node_modules` on the way to `csstype`).
 */
export function servesDirectory(layout: ConfinedLayout, dir: string): boolean {
  const resolved = path.resolve(dir);
  if (resolved === layout.stageDir) return true;
  return layout.readRoots.some((root) => isInside(root.dir, resolved) || isInside(resolved, root.dir));
}

/**
 * A `CompilerHost` that serves only the staged entry, `sdk.d.ts`, the tsconfig, the React and `csstype`
 * declarations and TypeScript's `lib.*.d.ts`; every other path is "not found". The default host reads
 * any file the process can, which turns type errors into an oracle for host file contents (a canvas
 * importing `/etc/x.d.ts` or `/// <reference path>`-ing it would see that file's types in diagnostics).
 * Module resolution runs on top of these primitives, so it cannot resolve to anything else either.
 */
export function createConfinedCompilerHost(
  ts: typeof TS,
  options: TS.CompilerOptions,
  layout: ConfinedLayout,
): TS.CompilerHost {
  const base = ts.createCompilerHost(options, true);
  const fileExists = (file: string) => servesFile(layout, file) && ts.sys.fileExists(file);
  const readFile = (file: string) => (fileExists(file) ? ts.sys.readFile(file) : undefined);
  return {
    ...base,
    getCurrentDirectory: () => layout.stageDir,
    fileExists,
    readFile,
    directoryExists: (dir) => servesDirectory(layout, dir) && ts.sys.directoryExists(dir),
    getDirectories: () => [],
    readDirectory: () => [],
    realpath: (file) => (servesFile(layout, file) ? (ts.sys.realpath?.(file) ?? file) : file),
    getSourceFile: (fileName, languageVersionOrOptions) => {
      const text = readFile(fileName);
      return text === undefined ? undefined : ts.createSourceFile(fileName, text, languageVersionOrOptions, true);
    },
    writeFile: () => {},
  };
}

/**
 * Replace the known host directories in diagnostic text with short labels so the agent never sees
 * where `@types/react` or TypeScript live on the host. Paths inside the staging dir are already
 * printed relative to it by the diagnostic formatter.
 */
export function redactHostPaths(text: string, labels: readonly HostPathLabel[]): string {
  return [...labels]
    .sort((a, b) => b.dir.length - a.dir.length)
    .reduce((out, { dir, label }) => out.split(dir).join(label), text);
}

const PATH_LIKE_SPECIFIER = /^(?:\/|file:|[A-Za-z]:[\\/]|\\\\)|(?:^|[\\/])\.\.(?:[\\/]|$)/;

/**
 * Diagnostics quote the module specifier the author wrote ("Cannot find module '/home/x/y.ts'").
 * When it is an absolute, `file:` or parent-relative path, replace it so host layout the author probed
 * for is not echoed back; the message keeps its code and meaning.
 */
export function redactPathSpecifiers(text: string): string {
  return text.replace(/(\bmodule\s+)'([^'\n]*)'/g, (match, prefix: string, specifier: string) =>
    PATH_LIKE_SPECIFIER.test(specifier) ? `${prefix}'<path redacted>'` : match,
  );
}
