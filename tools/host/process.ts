import { isUtf8 } from "node:buffer";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

type Options = {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  input: string;
  timeoutMs: number;
  signal?: AbortSignal;
  maxBytes?: number;
  strictUtf8?: boolean;
};

type Result = {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
};

const canceled = "Host canceled";
const unconfirmed = "Host group termination unconfirmed. Reconcile before retrying.";

// A detached POSIX child is the leader of a new process group. Address only that
// group, including workers that may keep inherited pipes open after the leader exits.
function groupGone(pid: number, signal: 0 | "SIGKILL") {
  try {
    process.kill(-pid, signal);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

export async function runProcess(options: Options): Promise<Result> {
  const { file, args, cwd, env, input, signal, timeoutMs, maxBytes = 2 * 1024 * 1024 } = options;
  if (process.platform === "win32") throw new Error("Host requires POSIX process groups");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 64 * 1024 * 1024) {
    throw new Error("Invalid host process limits");
  }
  if (signal?.aborted) throw new Error(canceled);
  const deadline = performance.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(file, args, { cwd, env, detached: true, shell: false, stdio: "pipe" });
    } catch {
      reject(new Error("Host launch failed"));
      return;
    }
    const pid = child.pid;
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let bytes = 0;
    let failure: string | undefined;
    let cleanup: NodeJS.Timeout | undefined;
    let closed = false;
    let done = false;

    function finish(result?: Result) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      clearTimeout(cleanup);
      signal?.removeEventListener("abort", abort);
      if (result && !failure) resolve(result);
      else reject(new Error(failure ?? unconfirmed));
    }

    function stop(reason: string) {
      if (failure || done) return;
      failure = reason;
      child.stdin.destroy();
      if (pid && pid > 1) groupGone(pid, "SIGKILL");
      // Do not report a confirmed stop while close or group exit is outstanding.
      const until = performance.now() + 2_000;
      function check() {
        if (closed && (!pid || groupGone(pid, 0))) return finish();
        if (performance.now() >= until) {
          failure = unconfirmed;
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
          return finish();
        }
        cleanup = setTimeout(check, 15);
      }
      check();
    }

    const abort = () => stop(canceled);
    const timeout = setTimeout(() => stop("Host timed out"), Math.max(0, deadline - performance.now()));
    const collect = (target: Buffer[]) => (chunk: Buffer) => {
      if (failure) return;
      bytes += chunk.length;
      if (bytes > maxBytes) return stop("Host output exceeds limit");
      target.push(chunk);
    };
    child.once("error", () => stop("Host launch failed"));
    child.stdin.once("error", () => stop("Host input interrupted"));
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.stdout.once("error", () => stop("Host output interrupted"));
    child.stderr.once("error", () => stop("Host output interrupted"));
    child.once("exit", () => {
      if (pid && !groupGone(pid, 0)) stop("Host left a running worker");
    });
    child.once("close", (code, exitSignal) => {
      closed = true;
      if (failure) return;
      if (performance.now() >= deadline) return stop("Host timed out");
      if (!child.stdin.writableFinished) return stop("Host input interrupted");
      const output = Buffer.concat(stdout);
      const diagnostics = Buffer.concat(stderr);
      if (options.strictUtf8 && (!isUtf8(output) || !isUtf8(diagnostics))) {
        failure = "Invalid UTF-8 host output";
        return finish();
      }
      finish({ code, signal: exitSignal, stdout: output.toString(), stderr: diagnostics.toString() });
    });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) return abort();
    child.stdin.end(input);
  });
}
