// Two network slots, only one of them for background work. Existing work is
// shared/promoted; a new date drops obsolete queued jobs, never active results.
export class AttachmentTasks {
  constructor() {
    this.jobs = new Map();
    this.running = 0;
    this.order = 0;
  }
  run(key, work, priority = 0, tag = "") {
    let job = this.jobs.get(key);
    if (job) {
      job.priority = Math.max(job.priority, priority);
      job.tag = tag || job.tag;
      this.pump();
      return job.promise;
    }
    let resolve, reject;
    const promise = new Promise((a, b) => {
      resolve = a;
      reject = b;
    });
    job = {
      key,
      work,
      priority,
      tag,
      order: this.order++,
      promise,
      resolve,
      reject,
      running: false,
    };
    this.jobs.set(key, job);
    this.pump();
    return promise;
  }
  promote(key, priority, tag) {
    const job = this.jobs.get(key);
    if (job) {
      job.priority = Math.max(job.priority, priority);
      if (tag) job.tag = tag;
      this.pump();
    }
  }
  prune(keep) {
    for (const [key, job] of this.jobs)
      if (!job.running && !keep(job)) {
        this.jobs.delete(key);
        job.reject({ code: "attachment-job-superseded" });
      }
  }
  clear() {
    this.prune(() => false);
  }
  pump() {
    while (this.running < 2) {
      const background = [...this.jobs.values()].some(
        (j) => j.running && j.priority < 90,
      );
      const job = [...this.jobs.values()]
        .filter((j) => !j.running && (!background || j.priority >= 90))
        .sort((a, b) => b.priority - a.priority || a.order - b.order)[0];
      if (!job) return;
      job.running = true;
      this.running++;
      Promise.resolve()
        .then(job.work)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.running--;
          if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
          this.pump();
        });
    }
  }
}
