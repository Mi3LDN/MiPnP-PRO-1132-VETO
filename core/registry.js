'use strict';
/** Declarative Check & Repair Plugin Registry (v3.0).
 *  Decouples engine scheduling, progress math, and parallel probing from hardcoded task lists. */

const ACTION_IDS = Object.freeze({
  ZOOM_CLOSE: 'zoom_close',
  ZOOM_UPDATE: 'zoom_update',
  CACHE_REFRESH: 'cache_refresh',
  DEEP_RESET: 'deep_reset',
  DNS_FLUSH: 'dns_flush',
  ZOOM_LAUNCH: 'zoom_launch'
});

const MUTATING_REPAIR_ACTIONS = new Set([
  ACTION_IDS.CACHE_REFRESH,
  ACTION_IDS.DNS_FLUSH,
  ACTION_IDS.DEEP_RESET
]);

class CheckRegistry {
  constructor() {
    this.items = [];
  }
  register(plugin) {
    if (!plugin || typeof plugin.id !== 'string' || typeof plugin.run !== 'function') {
      throw new Error('Check plugin requires an id and run() function.');
    }
    this.items = this.items.filter(x => x.id !== plugin.id);
    this.items.push({
      category: 'system',
      platforms: ['darwin', 'win32', 'linux'],
      parallel: true,
      ...plugin
    });
    return this;
  }
  list(platform = process.platform) {
    return this.items.filter(p => !p.platforms || p.platforms.includes(platform));
  }
  async runAll({ context = {}, onCheck = () => {}, platform = process.platform, concurrency = 4 } = {}) {
    const active = this.list(platform);
    const sequential = active.filter(p => p.parallel === false);
    const parallel = active.filter(p => p.parallel !== false);
    const collected = [];
    let emittedCount = 0;

    const emitChecks = async result => {
      const list = Array.isArray(result) ? result : result ? [result] : [];
      for (const item of list) {
        collected.push(item);
        emittedCount++;
        await onCheck(item, emittedCount, Math.max(emittedCount, active.length));
      }
    };

    for (const plugin of sequential) {
      const res = await plugin.run(context);
      await emitChecks(res);
    }

    // Bounded concurrency for independent read-only probes
    const queue = [...parallel];
    const workers = Array.from({ length: Math.min(concurrency, queue.length || 1) }, async () => {
      while (queue.length) {
        const plugin = queue.shift();
        if (!plugin) break;
        const res = await plugin.run(context);
        await emitChecks(res);
      }
    });
    await Promise.all(workers);
    return collected;
  }
}

class RepairRegistry {
  constructor() {
    this.repairs = new Map();
  }
  register(repair) {
    if (!repair || typeof repair.id !== 'string') throw new Error('Repair plugin requires an id.');
    this.repairs.set(repair.id, repair);
    return this;
  }
  get(id) { return this.repairs.get(id) || null; }
  list() { return [...this.repairs.values()]; }
}

module.exports = { ACTION_IDS, MUTATING_REPAIR_ACTIONS, CheckRegistry, RepairRegistry };
