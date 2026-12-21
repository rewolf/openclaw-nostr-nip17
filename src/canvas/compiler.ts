import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { normalizeCanvasId } from "./canvas-id.js";
import { CANVAS_SDK_DTS, CANVAS_SDK_MODULE } from "./sdk-types.js";
import { ensureStagingRoot } from "./staging-root.js";

/** Modules the viewer provides at runtime; never bundled into the canvas. */
export const CANVAS_EXTERNALS = ["react", "react/jsx-runtime", CANVAS_SDK_MODULE] as const;

export const MAX_CANVAS_SOURCE_BYTES = 256 * 1024;
export const MAX_CANVAS_BUNDLE_BYTES = 2 * 1024 * 1024;
/** Upper bound for each compile step (typecheck, bundle) so a pathological canvas cannot hang a publish. */
export const DEFAULT_CANVAS_COMPILE_TIMEOUT_MS = 60_000;

/** Throw the (stable-wording) size error when `bytes` exceeds the source cap. */
export function assertCanvasSourceSize(bytes: number): void {
  if (bytes > MAX_CANVAS_SOURCE_BYTES) {
    throw new Error(`Canvas source is ${bytes} bytes; the limit is ${MAX_CANVAS_SOURCE_BYTES}`);
  }
}

export type CanvasCompilePhase = "typecheck" | "bundle";

function timeoutDiagnostics(phase: CanvasCompilePhase, timeoutMs: number): string {
  return `${phase} timed out after ${timeoutMs} ms; simplify the canvas`;
}

/** Raised when the canvas does not typecheck or bundle; `diagnostics` is agent-readable. */
export class CanvasCompileError extends Error {
  readonly phase: CanvasCompilePhase;
  readonly diagnostics: string;

  constructor(phase: CanvasCompilePhase, diagnostics: string) {
    super(`Canvas ${phase} failed:\n${diagnostics.trim()}`);
    this.name = "CanvasCompileError";
    this.phase = phase;
    this.diagnostics = diagnostics.trim();
  }
}

export interface CompiledCanvas {
  canvasId: string;
  /** Exact compiled bytes that are hashed and uploaded. */
  js: Buffer;
  /** SHA-256 hex over `js`. */
  sha256: string;
  /** Upload file name, `<canvasId>.canvas.js`. */
  fileName: string;
  jsPath: string;
  sourcePath: string;
  /** Remove this compile's staging directory. Idempotent; call once the bytes are uploaded. */
  cleanup: () => Promise<void>;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function reactTypesDir(): string {
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve("@types/react/package.json"));
}

/** Canvas tsconfig: strict, DOM, automatic JSX; only the SDK and React types resolve. */
export function buildCanvasTsconfig(params: { sourceFileName: string }): Record<string, unknown> {
  const reactDir = reactTypesDir();
  return {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      jsx: "react-jsx",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      isolatedModules: true,
      types: [],
      paths: {
        react: [path.join(reactDir, "index.d.ts")],
        "react/jsx-runtime": [path.join(reactDir, "jsx-runtime.d.ts")],
      },
    },
    files: ["./sdk.d.ts", `./${params.sourceFileName}`],
  };
}

async function typecheck(stageDir: string, tsconfigPath: string, timeoutMs: number): Promise<void> {
  const ts = (await import("typescript")).default;
  const formatHost: import("typescript").FormatDiagnosticsHost = {
    getCanonicalFileName: (file) => file,
    getCurrentDirectory: () => stageDir,
    getNewLine: () => "\n",
  };

  const parsed = ts.getParsedCommandLineOfConfigFile(
    tsconfigPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(`Canvas tsconfig is invalid: ${ts.formatDiagnostic(diagnostic, formatHost)}`);
      },
    },
  );
  if (!parsed) {
    throw new Error(`Canvas tsconfig could not be read: ${tsconfigPath}`);
  }

  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  const deadline = Date.now() + timeoutMs;
  const cancellationToken: import("typescript").CancellationToken = {
    isCancellationRequested: () => Date.now() >= deadline,
    throwIfCancellationRequested: () => {
      if (Date.now() >= deadline) throw new ts.OperationCanceledException();
    },
  };
  let diagnostics: readonly import("typescript").Diagnostic[];
  try {
    diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program, undefined, cancellationToken)];
  } catch (err) {
    if (err instanceof ts.OperationCanceledException) {
      throw new CanvasCompileError("typecheck", timeoutDiagnostics("typecheck", timeoutMs));
    }
    throw err;
  }
  if (diagnostics.length > 0) {
    throw new CanvasCompileError("typecheck", ts.formatDiagnostics(diagnostics, formatHost));
  }
}

/** Reject with `onTimeout()` if `run` has not settled within `timeoutMs`; always clears the timer. */
export async function withTimeout<T>(
  run: () => Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error | Promise<Error>,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      Promise.resolve(onTimeout()).then(reject, reject);
    }, timeoutMs);
  });
  try {
    return await Promise.race([run(), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** Message for an import the bundler refuses; names the specifier but never reads or echoes its target. */
export function disallowedImportMessage(specifier: string): string {
  return (
    `Import "${specifier}" is not allowed in a canvas. A canvas is one self-contained file that may only import ` +
    `${CANVAS_EXTERNALS.map((name) => `"${name}"`).join(", ")}; inline anything else into the file.`
  );
}

/**
 * esbuild plugin that confines the bundle to the staged entry plus {@link CANVAS_EXTERNALS}.
 * Every other specifier (absolute, `../`, `file:`, bare package) is rejected before esbuild
 * touches the filesystem, so no host file can be inlined into the uploaded bundle. This is the
 * authoritative gate; the typecheck alone can be bypassed with `// @ts-ignore`.
 */
export function canvasConfinementPlugin(sourcePath: string): import("esbuild").Plugin {
  const entry = path.resolve(sourcePath);
  const externals = new Set<string>(CANVAS_EXTERNALS);
  return {
    name: "canvas-confinement",
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") {
          if (path.resolve(args.path) === entry) return undefined;
          return { errors: [{ text: disallowedImportMessage(args.path) }] };
        }
        if (externals.has(args.path)) return { path: args.path, external: true };
        return { errors: [{ text: disallowedImportMessage(args.path) }] };
      });
    },
  };
}

async function bundle(stageDir: string, sourcePath: string, timeoutMs: number): Promise<Buffer> {
  const esbuild = await import("esbuild");
  const context = await esbuild.context({
    entryPoints: [sourcePath],
    outfile: path.join(stageDir, "bundle.out.js"),
    absWorkingDir: stageDir,
    bundle: true,
    format: "cjs",
    jsx: "automatic",
    platform: "browser",
    target: "es2022",
    external: [...CANVAS_EXTERNALS],
    plugins: [canvasConfinementPlugin(sourcePath)],
    write: false,
    logLevel: "silent",
  });
  try {
    const result = await withTimeout(
      () => context.rebuild(),
      timeoutMs,
      async () => {
        await context.cancel();
        return new CanvasCompileError("bundle", timeoutDiagnostics("bundle", timeoutMs));
      },
    );
    const output = result.outputFiles?.[0];
    if (!output) {
      throw new CanvasCompileError("bundle", "esbuild produced no output file");
    }
    return Buffer.from(output.contents);
  } catch (err) {
    if (err instanceof CanvasCompileError) throw err;
    const errors = (err as { errors?: import("esbuild").Message[] }).errors;
    if (errors?.length) {
      const formatted = await esbuild.formatMessages(errors, { kind: "error", color: false });
      throw new CanvasCompileError("bundle", formatted.join("\n"));
    }
    throw err;
  } finally {
    await context.dispose();
  }
}

/**
 * Compile one `.canvas.tsx`: stage it with the SDK `.d.ts` and tsconfig, run `tsc --noEmit`
 * semantics, then bundle to CommonJS with esbuild. Aborts (throws) before bundling on type
 * errors so nothing is ever uploaded for a canvas that does not compile.
 *
 * The bundle is confined to the staged entry and {@link CANVAS_EXTERNALS} by
 * {@link canvasConfinementPlugin}; any other import fails the `bundle` phase.
 *
 * Each call stages into its own `<stagingDir>/<canvasId>-XXXXXX/` directory, so concurrent
 * publishes of the same `canvasId` never share files. The directory is removed on failure;
 * on success the caller invokes `cleanup()` once the bytes have been uploaded.
 */
export async function compileCanvas(params: {
  source: string;
  canvasId: string;
  stagingDir: string;
  /** Per-step limit for typecheck and bundle; default {@link DEFAULT_CANVAS_COMPILE_TIMEOUT_MS}. */
  timeoutMs?: number;
}): Promise<CompiledCanvas> {
  const canvasId = normalizeCanvasId(params.canvasId);
  const sourceBytes = Buffer.byteLength(params.source, "utf8");
  if (!params.source.trim()) {
    throw new Error("Canvas source is empty");
  }
  assertCanvasSourceSize(sourceBytes);
  const timeoutMs = params.timeoutMs ?? DEFAULT_CANVAS_COMPILE_TIMEOUT_MS;

  const stagingRoot = path.resolve(params.stagingDir);
  // Owner-only and verified (real dir, our uid, no group/other bits): another local user must
  // not be able to read or swap staged sources and bundles.
  await ensureStagingRoot(stagingRoot);
  const stageDir = await mkdtemp(path.join(stagingRoot, `${canvasId}-`));
  const cleanup = () => rm(stageDir, { recursive: true, force: true });

  const sourceFileName = `${canvasId}.canvas.tsx`;
  const sourcePath = path.join(stageDir, sourceFileName);
  const jsFileName = `${canvasId}.canvas.js`;
  const jsPath = path.join(stageDir, jsFileName);
  const tsconfigPath = path.join(stageDir, "tsconfig.json");

  try {
    await Promise.all([
      writeFile(sourcePath, params.source, "utf8"),
      writeFile(path.join(stageDir, "sdk.d.ts"), CANVAS_SDK_DTS, "utf8"),
      writeFile(tsconfigPath, JSON.stringify(buildCanvasTsconfig({ sourceFileName }), null, 2), "utf8"),
    ]);

    await typecheck(stageDir, tsconfigPath, timeoutMs);
    const js = await bundle(stageDir, sourcePath, timeoutMs);
    if (js.byteLength > MAX_CANVAS_BUNDLE_BYTES) {
      throw new Error(`Compiled canvas is ${js.byteLength} bytes; the limit is ${MAX_CANVAS_BUNDLE_BYTES}`);
    }
    await writeFile(jsPath, js);

    return { canvasId, js, sha256: sha256Hex(js), fileName: jsFileName, jsPath, sourcePath, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
