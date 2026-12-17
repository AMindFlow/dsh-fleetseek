// WP-A / #332 / #153 — PID / RSS / SIGKILL probe. Stays alive after replying so the
// parent can check child.pid === worker PID, run `ps -o rss= -p child.pid` and SIGKILL.
process.once("message", (msg) => {
  process.send(
    {
      id: msg.id,
      pid: process.pid,
      ppid: process.ppid,
      node: process.versions.node,
      electron: process.versions.electron || null,
      execPath: process.execPath,
      rss: process.memoryUsage().rss,
    },
    () => {},
  );
});
// keep the worker alive until the parent SIGKILLs it
setInterval(() => {}, 1000);
