import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { normalizeCanvasId } from "./canvas-id.js";
import { CANVAS_SDK_DTS, CANVAS_SDK_MODULE } from "./sdk-types.js";

/** Modules the viewer provides at runtime; never bundled into the canvas. */
export const CANVAS_EXTERNALS = ["react", "react/jsx-runtime", CANVAS_SDK_MODULE] as const;

export const MAX_CANVAS_SOURCE_BYTES = 256 * 1024;
export const MAX_CANVAS_BUNDLE_BYTES = 2 * 1024 * 1024;

export type CanvasCompilePhase = "typecheck" | "bundle";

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

async function typecheck(stageDir: string, tsconfigPath: string): Promise<void> {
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
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
  if (diagnostics.length > 0) {
    throw new CanvasCompileError("typecheck", ts.formatDiagnostics(diagnostics, formatHost));
  }
}

async function bundle(stageDir: string, sourcePath: string, jsPath: string): Promise<Buffer> {
  const esbuild = await import("esbuild");
  try {
    const result = await esbuild.build({
      entryPoints: [sourcePath],
      outfile: jsPath,
      absWorkingDir: stageDir,
      bundle: true,
      format: "cjs",
      jsx: "automatic",
      platform: "browser",
      target: "es2022",
      external: [...CANVAS_EXTERNALS],
      write: false,
      logLevel: "silent",
    });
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
  }
}

/**
 * Compile one `.canvas.tsx`: stage it with the SDK `.d.ts` and tsconfig, run `tsc --noEmit`
 * semantics, then bundle to CommonJS with esbuild. Aborts (throws) before bundling on type
 * errors so nothing is ever uploaded for a canvas that does not compile.
 */
export async function compileCanvas(params: {
  source: string;
  canvasId: string;
  stagingDir: string;
}): Promise<CompiledCanvas> {
  const canvasId = normalizeCanvasId(params.canvasId);
  const sourceBytes = Buffer.byteLength(params.source, "utf8");
  if (!params.source.trim()) {
    throw new Error("Canvas source is empty");
  }
  if (sourceBytes > MAX_CANVAS_SOURCE_BYTES) {
    throw new Error(`Canvas source is ${sourceBytes} bytes; the limit is ${MAX_CANVAS_SOURCE_BYTES}`);
  }

  const stageDir = path.resolve(params.stagingDir, canvasId);
  const sourceFileName = `${canvasId}.canvas.tsx`;
  const sourcePath = path.join(stageDir, sourceFileName);
  const jsFileName = `${canvasId}.canvas.js`;
  const jsPath = path.join(stageDir, jsFileName);
  const tsconfigPath = path.join(stageDir, "tsconfig.json");

  await mkdir(stageDir, { recursive: true });
  await Promise.all([
    writeFile(sourcePath, params.source, "utf8"),
    writeFile(path.join(stageDir, "sdk.d.ts"), CANVAS_SDK_DTS, "utf8"),
    writeFile(tsconfigPath, JSON.stringify(buildCanvasTsconfig({ sourceFileName }), null, 2), "utf8"),
  ]);

  await typecheck(stageDir, tsconfigPath);
  const js = await bundle(stageDir, sourcePath, jsPath);
  if (js.byteLength > MAX_CANVAS_BUNDLE_BYTES) {
    throw new Error(`Compiled canvas is ${js.byteLength} bytes; the limit is ${MAX_CANVAS_BUNDLE_BYTES}`);
  }
  await writeFile(jsPath, js);

  return { canvasId, js, sha256: sha256Hex(js), fileName: jsFileName, jsPath, sourcePath };
}
