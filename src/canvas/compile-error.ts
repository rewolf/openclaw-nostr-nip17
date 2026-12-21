export type CanvasCompilePhase = "typecheck" | "bundle";

export function timeoutDiagnostics(phase: CanvasCompilePhase, timeoutMs: number): string {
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
