import { readFile, realpath, stat } from "node:fs/promises";
import type { WrappedPublishResult } from "../nip17-bus.js";
import { extractThreadFromSessionKey } from "../threading/session-route.js";
import { normalizeCanvasId } from "./canvas-id.js";
import type { ResolvedCanvasSettings } from "./canvas-config.js";
import { resolveCanvasRecipient } from "./canvas-recipient.js";
import {
  buildCanvasRumorTemplate,
  normalizeCanvasSummary,
  normalizeCanvasTitle,
  type CanvasRumorTemplate,
} from "./canvas-rumor.js";
import { assertCanvasSourceSize, compileCanvas, type CompiledCanvas } from "./compiler.js";
import { assertAllowedRawResourceUrl } from "./raw-url-origin.js";
import { uploadCanvasBundle, type SharingUploadResult } from "./sharing-upload.js";
import { assertInsideSourceRoots } from "./source-roots.js";

export interface PublishCanvasLog {
  info?: (msg: string) => void;
  warn?: (msg: string) => void;
  error?: (msg: string) => void;
}

/** The slice of the NIP-17 bus that publish needs (keeps this module bus-agnostic). */
export interface CanvasPublishBus {
  sendCanvas: (toPubkey: string, template: CanvasRumorTemplate) => Promise<WrappedPublishResult>;
}

/** Overridable collaborators; production uses the real compiler and Sharing upload. */
export interface PublishCanvasDeps {
  compile: typeof compileCanvas;
  upload: typeof uploadCanvasBundle;
  nowSec: () => number;
}

const PREFLIGHT_URL = "https://preflight.invalid/canvas.js";
const PREFLIGHT_SHA256 = "0".repeat(64);

const defaultDeps: PublishCanvasDeps = {
  compile: compileCanvas,
  upload: uploadCanvasBundle,
  nowSec: () => Math.floor(Date.now() / 1000),
};

export interface PublishCanvasParams {
  canvasId: string;
  title: string;
  /** Inline `.canvas.tsx` source. Exactly one of `source` / `sourcePath`. */
  source?: string;
  /** Path to a `.canvas.tsx` on the OpenClaw host. */
  sourcePath?: string;
  summary?: string;
  to?: string;
  threadId?: string;
  parentRumorId?: string;
  accountId: string;
  sessionKey?: string | null;
  allowFrom?: readonly (string | number)[] | null;
  settings: ResolvedCanvasSettings;
  bus: CanvasPublishBus;
  log?: PublishCanvasLog;
  deps?: Partial<PublishCanvasDeps>;
}

export type PublishCanvasDetails = {
  canvasId: string;
  title: string;
  rumorId: string;
  wrapId: string;
  to: string;
  recipient: string;
  url: string;
  sha256: string;
  threadId?: string;
  expiresAt: number;
  accountId: string;
};

/** File-system calls `readCanvasSource` makes; overridable so tests can prove an oversize file is never read. */
export interface CanvasSourceIo {
  realpath: (path: string) => Promise<string>;
  stat: (path: string) => Promise<{ isFile(): boolean; size: number }>;
  readFile: (path: string) => Promise<Buffer>;
}

const defaultSourceIo: CanvasSourceIo = { realpath, stat, readFile };

export interface ReadCanvasSourceOptions {
  /** `canvas.sourceRoots`; when set, a `sourcePath` must resolve inside one of them. */
  sourceRoots?: readonly string[];
  io?: Partial<CanvasSourceIo>;
}

/**
 * Load the canvas source from the inline string or a `.canvas.tsx` path (exactly one).
 *
 * A `sourcePath` is `realpath`'d, confined to `sourceRoots` when configured, and `stat`ed so an
 * oversize file is rejected before it is read. The post-read check stays as a backstop for a file
 * that grew between `stat` and `read`. Inline `source` is neither root-confined nor size-checked
 * here (`compileCanvas` enforces the cap on it).
 */
export async function readCanvasSource(
  params: { source?: string; sourcePath?: string },
  options: ReadCanvasSourceOptions = {},
): Promise<string> {
  const io = { ...defaultSourceIo, ...options.io };
  const hasSource = typeof params.source === "string" && params.source.length > 0;
  const hasPath = typeof params.sourcePath === "string" && params.sourcePath.trim().length > 0;
  if (hasSource === hasPath) {
    throw new Error("publish_canvas requires exactly one of `source` (inline TSX) or `sourcePath` (a .canvas.tsx file)");
  }
  if (hasSource) return params.source!;

  const sourcePath = params.sourcePath!.trim();
  if (!sourcePath.endsWith(".canvas.tsx")) {
    throw new Error(`sourcePath must be a .canvas.tsx file, got "${sourcePath}"`);
  }
  try {
    // Resolve symlinks first: `x.canvas.tsx -> /etc/passwd` must not be read as canvas source.
    const resolved = await io.realpath(sourcePath);
    // After realpath (a symlink inside a root that points outside it is rejected) and before any
    // check that would echo `resolved`: an out-of-root target must only ever see the sourceRoots error.
    await assertInsideSourceRoots(resolved, options.sourceRoots);
    if (!resolved.endsWith(".canvas.tsx")) {
      throw new Error(`it resolves to "${resolved}", which is not a .canvas.tsx file (symlinks must point at one)`);
    }
    const info = await io.stat(resolved);
    if (!info.isFile()) {
      throw new Error(`it resolves to "${resolved}", which is not a regular file`);
    }
    assertCanvasSourceSize(info.size);
    const text = await io.readFile(resolved);
    assertCanvasSourceSize(text.byteLength);
    return text.toString("utf8");
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not read canvas sourcePath ${sourcePath}: ${reason}`);
  }
}

/**
 * Compile → upload → publish a canvas.
 * Fail closed: a compile error aborts before upload, an upload error aborts before publish,
 * and the recipient is resolved first so a misrouted canvas never costs a compile.
 */
export async function publishCanvas(params: PublishCanvasParams): Promise<PublishCanvasDetails> {
  const deps = { ...defaultDeps, ...params.deps };
  const { settings, log } = params;
  const canvasId = normalizeCanvasId(params.canvasId);
  const title = normalizeCanvasTitle(params.title);
  const summary = normalizeCanvasSummary(params.summary);
  const tag = `d=${canvasId} account=${params.accountId}`;

  const stage = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log?.error?.(`canvas ${name} failed ${tag}: ${message}`);
      throw err;
    }
  };

  const recipient = resolveCanvasRecipient({
    to: params.to,
    sessionKey: params.sessionKey,
    allowFrom: params.allowFrom,
    recipientUsers: settings.recipientUsers,
  });
  const threadId =
    params.threadId ?? (params.sessionKey ? extractThreadFromSessionKey(params.sessionKey).threadId : undefined);

  // Dry-run the rumor with placeholder url/hash so bad thread/parent/expiry input fails
  // before a compile and, more importantly, before an upload that would be left orphaned.
  buildCanvasRumorTemplate({
    recipientPubkey: recipient.pubkey,
    canvasId,
    title,
    summary,
    url: PREFLIGHT_URL,
    sha256: PREFLIGHT_SHA256,
    threadId,
    parentRumorId: params.parentRumorId,
  });

  const source = await readCanvasSource(params, { sourceRoots: settings.sourceRoots });

  const compiled: CompiledCanvas = await stage("compile", () =>
    deps.compile({ source, canvasId, stagingDir: settings.stagingDir }),
  );

  try {
    const uploaded: SharingUploadResult = await stage("upload", () =>
      deps.upload({
        baseUrl: settings.sharingBaseUrl,
        token: settings.sharingToken,
        userId: settings.sharingUserId,
        recipient: recipient.username,
        fileName: compiled.fileName,
        shareName: title,
        bytes: compiled.js,
        ttlMinutes: settings.ttlMinutes,
      }),
    );

    // Before anything is published: the pointer must only name an origin we trust. On failure the
    // private share just uploaded is not deleted; it expires with its TTL.
    // The normalized href it returns is the exact string that was validated; publish and report that.
    const rawResourceUrl = await stage("url-check", async () => {
      try {
        return assertAllowedRawResourceUrl({
          rawResourceUrl: uploaded.rawResourceUrl,
          sharingBaseUrl: settings.sharingBaseUrl,
          allowedRawOrigins: settings.allowedRawOrigins,
        });
      } catch (err) {
        log?.warn?.(`canvas share uploaded but not published (expires via ttl) ${tag}`);
        throw err;
      }
    });

    const expiresAt = deps.nowSec() + settings.ttlMinutes * 60;
    const published = await stage("publish", async () => {
      const template = buildCanvasRumorTemplate({
        recipientPubkey: recipient.pubkey,
        canvasId,
        title,
        url: rawResourceUrl,
        sha256: compiled.sha256,
        summary,
        expirationSec: expiresAt,
        threadId,
        parentRumorId: params.parentRumorId,
        createdAtSec: deps.nowSec(),
      });
      return params.bus.sendCanvas(recipient.pubkey, template);
    });

    log?.info?.(
      `canvas published rumorId=${published.rumorId} wrapId=${published.wrapId} ${tag}` +
        ` recipient=${recipient.username} sha256=${compiled.sha256}`,
    );

    return {
      canvasId,
      title,
      rumorId: published.rumorId,
      wrapId: published.wrapId,
      to: recipient.pubkey,
      recipient: recipient.username,
      url: rawResourceUrl,
      sha256: compiled.sha256,
      ...(threadId ? { threadId } : {}),
      expiresAt,
      accountId: params.accountId,
    };
  } finally {
    await compiled.cleanup().catch((err) => {
      log?.warn?.(`canvas staging cleanup failed ${tag}: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
}
