'use strict';
/** One lock shared by recovery runs, manual repairs and restores, so two of them never move the same files at once. */
class OperationLock {
  constructor() { this.holder = null; }
  get busy() { return this.holder !== null; }
  /** Returns a release function. Throws if another operation holds the lock. */
  acquire(name) {
    if (this.holder) throw new Error(`${this.holder} is already in progress. Wait for it to finish, then try again.`);
    const token = { name }; this.holder = name; this.token = token;
    return () => { if (this.token === token) { this.holder = null; this.token = null; } };
  }
  async run(name, fn) {
    const release = this.acquire(name);
    try { return await fn(); } finally { release(); }
  }
}
module.exports = { OperationLock };
