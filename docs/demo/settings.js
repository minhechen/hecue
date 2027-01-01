(() => {
  "use strict";

  // Each case gets a separate in-memory service. Reopening a view always reads
  // the account, even if the previous view reported success with a stale value.
  function account() {
    const records = { avery: "weekly", control: "weekly" };
    return {
      read: (id = "avery") => records[id],
      write(digest, refuse) {
        if (refuse) return 503;
        records.avery = digest;
        return 200;
      },
    };
  }

  function openView(service, fixed) {
    let saved = service.read();
    return {
      value: saved,
      save(selected, refuse = false) {
        // Same one-line change as the Fieldnotes example in tools/runtime/plans.ts.
        const body = fixed ? { digest: selected } : { digest: saved };
        const status = service.write(body.digest, refuse);
        if (status === 200) saved = selected;
        return { body, status, notice: status === 200 ? "changesSaved" : "saveRejected" };
      },
    };
  }

  function check(service, fixed, refuse) {
    const view = openView(service, fixed);
    const selected = "daily";
    const attempt = view.save(selected, refuse);
    const refreshed = openView(service, fixed).value;
    const fresh = openView(service, fixed).value;
    const stored = service.read();
    const control = service.read("control");
    const expected = refuse ? "weekly" : selected;
    const pass = view.value === "weekly" && attempt.status === (refuse ? 503 : 200) &&
      attempt.notice === (refuse ? "saveRejected" : "changesSaved") &&
      [refreshed, fresh, stored].every(value => value === expected) && control === "weekly";
    return { pass, expected, selected, ...attempt, refreshed, fresh, stored, control };
  }

  window.settingsDemo = Object.freeze({ account, openView, check });
})();
