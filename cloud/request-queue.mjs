// Keep the actor's security/commit boundary serial. Reorder work that has not
// started: foreground navigation must not sit behind a backlog of prefetches.
export class RequestQueue {
  constructor() {
    this.pending = [];
    this.active = false;
  }
  get foregroundWaiting() {
    return this.pending.some((task) => task.priority > 0);
  }
  run(work, priority = 10) {
    const promise = new Promise((resolve, reject) => {
      this.pending.push({ work, priority, resolve, reject });
    });
    this.pump();
    return promise;
  }
  pump() {
    if (this.active || !this.pending.length) return;
    this.active = true;
    Promise.resolve().then(async () => {
      // Stable sort keeps FIFO order within a priority, including writes.
      this.pending.sort((a, b) => b.priority - a.priority);
      const task = this.pending.shift();
      try {
        task.resolve(await task.work());
      } catch (error) {
        task.reject(error);
      } finally {
        this.active = false;
        this.pump();
      }
    });
  }
}
