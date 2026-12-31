import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import type { Request } from "./journal.ts";

function execute({ file, op, row, expected, backup }: Request) {
  const db = new DatabaseSync(file, { readOnly: op === "read", timeout: 3000 });
  try {
    const version = db.prepare("PRAGMA user_version").get()!.user_version;
    const create = version === 0 && expected?.sequence === 0;
    if (!create && version !== 1 && version !== 2) throw new Error("Unsupported storage version");
    if (op === "read") return db.prepare("SELECT * FROM events ORDER BY sequence").all();
    if (op === "backup" && backup) {
      db.prepare("VACUUM INTO ?").run(backup);
      return [];
    }

    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; BEGIN IMMEDIATE");
    if (create) {
      db.exec("CREATE TABLE events(sequence INTEGER PRIMARY KEY, digest TEXT NOT NULL, body TEXT NOT NULL) STRICT");
    }
    if (create || op === "upgrade") {
      db.exec("CREATE UNIQUE INDEX IF NOT EXISTS by_digest ON events(digest); PRAGMA user_version=2");
    }
    if (op === "append" && expected && row) {
      const head = db.prepare("SELECT sequence, digest FROM events ORDER BY sequence DESC LIMIT 1").get();
      if ((head?.sequence ?? 0) !== expected.sequence || (head?.digest ?? "") !== expected.digest) {
        throw new Error("Concurrent task update. Reload before continuing.");
      }
      db.prepare("INSERT INTO events VALUES(?,?,?)").run(row.sequence, row.digest, row.body);
    }
    db.exec("COMMIT");
    return [];
  } finally {
    db.close();
  }
}

parentPort!.postMessage(execute(workerData));
