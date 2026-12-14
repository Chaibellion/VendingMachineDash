'use strict';

// Works out which dashboard farm a Vending Machine line belongs to.
//
// Vending Machine names a farm four ways (docs/intake/Vending_Log_Report.md):
//   "<Farm>/<c>: …"  "<Farm>: …"  "Instance N …"  "… on 127.0.0.1:<port>"
// Names are matched case-insensitively against the farms table (filled by the
// shipper's /ingest/profile push). Instance numbers come from the farms table and
// from "Instance N: farming <Farm>" lines; ADB ports from "Connecting ADB to
// instance N" followed by "Connected to ADB device <serial>". Ports are not a fixed
// formula of the instance number, so they are only ever learned from the log.
//
// Renames: Vending Machine renames farms (e.g. "New farm 104" takes its in-game name),
// so a line can carry a name the last profile push didn't have yet. Such a name is
// learned as an alias when its turn starts on a known instance, and settled by the
// account check ("IGG ID logged in now N, wanted N"), since farm ids are "igg-<IggId>".

class FarmResolver {
  constructor(farms) {
    this.byName = new Map(); // lower-cased name -> farm id (from the farms table)
    this.aliases = new Map(); // lower-cased name -> farm id (learned from the log)
    this.byInstance = new Map(); // instance number -> farm id
    this.bySerial = new Map(); // "127.0.0.1:port" -> instance number
    this.pendingAdbInstance = null;
    for (const farm of farms) {
      this.byName.set(farm.name.toLowerCase(), farm.id);
      if (farm.instance_id !== null && farm.instance_id !== undefined) {
        this.byInstance.set(farm.instance_id, farm.id);
      }
    }
  }

  // The farms table wins over a learned alias.
  farmByName(name) {
    if (typeof name !== 'string') return null;
    const key = name.trim().toLowerCase();
    return this.byName.get(key) ?? this.aliases.get(key) ?? null;
  }

  isKnownName(name) {
    return typeof name === 'string' && this.byName.has(name.trim().toLowerCase());
  }

  learnAlias(name, farmId) {
    if (typeof name === 'string' && farmId) this.aliases.set(name.trim().toLowerCase(), farmId);
  }

  farmByInstance(instance) {
    return this.byInstance.get(instance) ?? null;
  }

  farmBySerial(serial) {
    const instance = this.bySerial.get(serial);
    return instance === undefined ? null : this.farmByInstance(instance);
  }

  // "Instance N: farming <Farm>" ties an instance to a farm for the rest of the stream.
  learnInstance(instance, farmId) {
    if (farmId) this.byInstance.set(instance, farmId);
  }

  adbConnecting(instance) {
    this.pendingAdbInstance = instance;
  }

  adbConnected(serial) {
    if (this.pendingAdbInstance === null) return;
    this.instanceShutdown(this.pendingAdbInstance); // an instance has one serial at a time
    this.bySerial.set(serial, this.pendingAdbInstance);
    this.pendingAdbInstance = null;
  }

  instanceShutdown(instance) {
    for (const [serial, owner] of this.bySerial) {
      if (owner === instance) this.bySerial.delete(serial);
    }
  }

  // Best-effort owner of any line (used for warnings and errors). A name prefix only
  // counts when it is a known farm, so "Popup on 127.0.0.1:…: …" is never a farm.
  resolve(message) {
    let m = message.match(/^(.+?)\/\d+[: ]/);
    if (m && this.farmByName(m[1])) return this.farmByName(m[1]);
    m = message.match(/^(.+?) \(instance (\d+)\)/);
    if (m && this.farmByName(m[1])) return this.farmByName(m[1]);
    m = message.match(/^(.+?): /);
    if (m && this.farmByName(m[1])) return this.farmByName(m[1]);
    m = message.match(/\b[Ii]nstance (\d+)\b/);
    if (m && this.farmByInstance(Number(m[1]))) return this.farmByInstance(Number(m[1]));
    m = message.match(/\b(\d{1,3}(?:\.\d{1,3}){3}:\d{2,5})\b/);
    if (m) return this.farmBySerial(m[1]);
    return null;
  }

  // Learned mappings survive between ingest batches (see index.js).
  snapshot() {
    return {
      byInstance: new Map(this.byInstance),
      bySerial: new Map(this.bySerial),
      aliases: new Map(this.aliases),
      pendingAdbInstance: this.pendingAdbInstance,
    };
  }

  restore(saved) {
    if (!saved) return;
    for (const [instance, farmId] of saved.byInstance) this.byInstance.set(instance, farmId);
    for (const [serial, instance] of saved.bySerial) this.bySerial.set(serial, instance);
    for (const [name, farmId] of saved.aliases || []) this.aliases.set(name, farmId);
    this.pendingAdbInstance = saved.pendingAdbInstance;
  }
}

module.exports = { FarmResolver };
