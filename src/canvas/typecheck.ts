import type * as TS from "typescript";
import { CanvasCompileError, timeoutDiagnostics } from "./compile-error.js";
import { buildConfinedLayout, createConfinedCompilerHost, redactHostPaths, redactPathSpecifiers } from "./typecheck-host.js";

export interface ForbiddenReference {
  kind: "path" | "types";
  /** 1-based line of the directive. */
  line: number;
}

async function loadTypeScript(): Promise<typeof TS> {
  return (await import("typescript")).default;
}

const lineOf = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

/**
 * `/// <reference path>` and `/// <reference types>` directives in `source`. Found with TypeScript's own
 * pre-processor, so a directive-looking string or ordinary comment is not a false positive. `lib`
 * references only name TypeScript's bundled libs and are allowed.
 */
export async function findForbiddenReferenceDirectives(source: string): Promise<ForbiddenReference[]> {
  const ts = await loadTypeScript();
  const info = ts.preProcessFile(source, true, false);
  return [
    ...info.referencedFiles.map((ref) => ({ kind: "path" as const, line: lineOf(source, ref.pos) })),
    ...info.typeReferenceDirectives.map((ref) => ({ kind: "types" as const, line: lineOf(source, ref.pos) })),
  ].sort((a, b) => a.line - b.line);
}

/**
 * Reject reference directives with a clear early error: they would make the typechecker open a file
 * or package of the canvas author's choosing, and the compiler host refuses them anyway.
 */
export async function assertNoReferenceDirectives(source: string): Promise<void> {
  const found = await findForbiddenReferenceDirectives(source);
  if (found.length === 0) return;
  const where = found.map((ref) => `/// <reference ${ref.kind}="..." /> on line ${ref.line}`).join("; ");
  throw new CanvasCompileError(
    "typecheck",
    `Triple-slash reference directives are not allowed in a canvas (${where}). ` +
      `Remove them: a canvas may only import "react" and "@homelab/canvas-sdk".`,
  );
}

/**
 * Typecheck the staged canvas (`tsc --noEmit` semantics) on a {@link createConfinedCompilerHost confined host}
 * so diagnostics cannot reveal host files. Throws {@link CanvasCompileError} with redacted diagnostics.
 */
export async function typecheck(stageDir: string, tsconfigPath: string, timeoutMs: number): Promise<void> {
  const ts = await loadTypeScript();
  const formatHost: TS.FormatDiagnosticsHost = {
    getCanonicalFileName: (file) => file,
    getCurrentDirectory: () => stageDir,
    getNewLine: () => "\n",
  };

  // Only the generated tsconfig is readable while parsing it, so `extends` or globs cannot reach the host.
  const parsed = ts.getParsedCommandLineOfConfigFile(
    tsconfigPath,
    {},
    {
      useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
      getCurrentDirectory: () => stageDir,
      readDirectory: () => [],
      fileExists: (file) => file === tsconfigPath && ts.sys.fileExists(file),
      readFile: (file) => (file === tsconfigPath ? ts.sys.readFile(file) : undefined),
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(`Canvas tsconfig is invalid: ${ts.formatDiagnostic(diagnostic, formatHost)}`);
      },
    },
  );
  if (!parsed) {
    throw new Error(`Canvas tsconfig could not be read: ${tsconfigPath}`);
  }

  const layout = buildConfinedLayout(ts, {
    stageDir,
    stageFiles: [tsconfigPath, ...parsed.fileNames],
    options: parsed.options,
  });
  const host = createConfinedCompilerHost(ts, parsed.options, layout);
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, host });

  const deadline = Date.now() + timeoutMs;
  const cancellationToken: TS.CancellationToken = {
    isCancellationRequested: () => Date.now() >= deadline,
    throwIfCancellationRequested: () => {
      if (Date.now() >= deadline) throw new ts.OperationCanceledException();
    },
  };
  let diagnostics: readonly TS.Diagnostic[];
  try {
    diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program, undefined, cancellationToken)];
  } catch (err) {
    if (err instanceof ts.OperationCanceledException) {
      throw new CanvasCompileError("typecheck", timeoutDiagnostics("typecheck", timeoutMs));
    }
    throw err;
  }
  if (diagnostics.length > 0) {
    const text = redactHostPaths(ts.formatDiagnostics(diagnostics, formatHost), layout.readRoots);
    throw new CanvasCompileError("typecheck", redactPathSpecifiers(text));
  }
}
