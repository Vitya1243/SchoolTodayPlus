// One channel per account and endpoint. A late read cannot overtake a local
// edit. Serialize writes so the *server* also ends up with the latest intent.
export function settingsChannel({
  active,
  read,
  write,
  values,
  apply,
  persist,
  showLastKnown = false,
}) {
  let preview,
    confirmed,
    revision = 0,
    selectionRevision = 0,
    reading,
    writing = false,
    error = "",
    notify,
    updated = 0;
  let locked = false;
  const pending = new Map();
  const current = () => ({
    ...values(confirmed),
    ...Object.fromEntries(pending),
  });
  function publish(commit = false) {
    if (!active()) return;
    if (commit && confirmed?.available) persist?.(values(confirmed));
    const selected = confirmed && current();
    if (confirmed?.available) apply?.(selected);
    notify?.({
      state: confirmed,
      selected,
      error,
      saving: writing || !!pending.size,
    });
  }
  function accept(state) {
    confirmed = state;
    updated = Date.now();
    error = "";
  }
  async function refresh() {
    if (!active() || locked || writing || pending.size) return;
    if (reading?.revision === revision) return reading.promise;
    const token = ++revision;
    const promise = (async () => {
      try {
        const state = await read();
        if (token !== revision || !active()) return;
        accept(state);
        publish(true);
        return state;
      } catch (e) {
        if (token !== revision || !active()) return;
        error =
          e.code === "account-settings-relogin-required"
            ? "Для синхронізації вийди й увійди у SchoolToday+ заново."
            : "Не вдалося оновити налаштування. Перевір з’єднання.";
        publish();
      } finally {
        if (reading?.revision === token) reading = undefined;
      }
    })();
    reading = { revision: token, promise };
    return promise;
  }
  async function flush() {
    if (writing || !active()) return;
    writing = true;
    let rejected = false;
    while (pending.size && active()) {
      const snapshot = current();
      const batch = new Map(pending);
      const changed = Object.fromEntries(batch);
      // Edits while the request is in flight replace the corresponding entry.
      const token = revision;
      let committed = false;
      try {
        const next = await write(changed, snapshot);
        if (!active()) return;
        if (!next?.available) throw Error("unavailable");
        accept(next);
        committed = true;
        const saved = values(next);
        if (Object.keys(changed).some((k) => saved[k] !== changed[k]))
          rejected = true;
      } catch {
        if (!active()) return;
        rejected = true;
      }
      // A newer full selection supersedes even the unchanged fields of a
      // failed request. Independent switches still roll back per field.
      if (selectionRevision > token) rejected = false;
      else
        for (const [k, v] of batch) if (pending.get(k) === v) pending.delete(k);
      if (token !== revision && committed) {
        const saved = values(confirmed);
        for (const [k, v] of pending) if (saved[k] === v) pending.delete(k);
      }
      if (rejected)
        error = "Не вдалося підтвердити всі зміни. Перевір вибір і з’єднання.";
      if (pending.size) publish(committed);
      else {
        writing = false;
        publish(committed);
        return rejected ? undefined : confirmed;
      }
    }
  }
  function enqueue(changes, replace) {
    if (!active() || locked || !confirmed?.available) return;
    revision++;
    error = "";
    if (replace) {
      selectionRevision = revision;
      pending.clear();
    }
    for (const [key, value] of Object.entries(changes)) pending.set(key, value);
    publish();
    return flush();
  }
  return {
    refresh,
    preview(snapshot) {
      preview = snapshot;
    },
    watch(fn) {
      notify = fn;
      if (
        confirmed &&
        (showLastKnown || writing || locked || Date.now() - updated < 60000)
      )
        publish();
      else if (preview) fn({ state: preview, selected: values(preview) });
      return refresh();
    },
    changeMany(changes) {
      return enqueue(changes, true);
    },
    change(key, value) {
      enqueue({ [key]: value }, false);
    },
    replace(state) {
      if (!active() || writing) return;
      revision++;
      accept(state);
      publish(true);
    },
    lock(value) {
      locked = value;
      if (value) revision++;
    },
    get saving() {
      return writing || !!pending.size;
    },
    active,
  };
}
