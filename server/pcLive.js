'use strict';

// The PC as it is now, for Home's System card: memory, drives, processor, graphics card and
// emulators. The dashboard runs on the bot's own PC, so it can read these itself. Nothing here runs
// by itself: a reading is taken when someone has the card open, and is shared by everyone who asks
// within KEEP_MS. Whatever this PC can't tell is null, and the card leaves it out.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

// A little under the pages' own minute, so each refresh gets a new reading.
const KEEP_MS = 50_000;
// The processor's load is measured between two looks: the last reading's, or if that is too long
// ago, one taken a second earlier.
const CPU_SPAN_MS = 1000;
const CPU_MAX_SPAN_MS = 2 * 60_000;
const PROGRAM_LIMIT_MS = 10_000;
const DRIVE_LIMIT_MS = 5000;
// The optional trackers in data/monitor (scripts/monitor) write every 30 s and every minute.
const TRACKER_MAX_AGE_MS = 3 * 60_000;
const MONITOR_DIR = path.join(__dirname, '..', 'data', 'monitor');
const TAIL_BYTES = 4096;

const GB = 1024 ** 3;
const MIN_DRIVE_GB = 10; // smaller ones are mounted disc images and recovery partitions
const DRIVE_LETTERS = [...'CDEFGHIJKLMNOPQRSTUVWXYZ'];

const numberOrNull = (text) => {
  const n = Number.parseFloat(text);
  return Number.isFinite(n) ? n : null;
};

function runProgram(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: PROGRAM_LIMIT_MS, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : stdout),
    );
  });
}
const system32 = (name) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);

// --- Drives ---------------------------------------------------------------------------------

// null for a letter without a drive, and for a drive that doesn't answer in time.
async function readDrive(letter, statfs) {
  let timer;
  const tooLate = new Promise((resolve) => {
    timer = setTimeout(resolve, DRIVE_LIMIT_MS, null);
  });
  try {
    const s = await Promise.race([statfs(`${letter}:\\`), tooLate]);
    if (!s || (s.blocks * s.bsize) / GB < MIN_DRIVE_GB) return null;
    return {
      drive: `${letter}:`,
      free_gb: (s.bavail * s.bsize) / GB,
      total_gb: (s.blocks * s.bsize) / GB,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// --- Processor ------------------------------------------------------------------------------

function cpuTimes(cpus) {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}
function cpuPercent(before, after) {
  const total = after.total - before.total;
  return total > 0 ? Math.round(100 * (1 - (after.idle - before.idle) / total)) : null;
}

// --- Trackers' files ------------------------------------------------------------------------

// The newest row of <name>_YYYYMMDD.csv as { column: text }, null when there is none or it is old.
async function lastTrackerRow(dir, name, now) {
  const day = new Date(now).toISOString().slice(0, 10).replaceAll('-', '');
  let file;
  try {
    file = await fs.promises.open(path.join(dir, `${name}_${day}.csv`));
    const { size } = await file.stat();
    const read = async (from, length) =>
      (await file.read(Buffer.alloc(length), 0, length, from)).buffer.toString('utf8');
    const start = await read(0, Math.min(size, TAIL_BYTES));
    const end = await read(Math.max(0, size - TAIL_BYTES), Math.min(size, TAIL_BYTES));
    const columns = start.split(/\r?\n/)[0].split(',');
    // Without what follows the last line break: that row may still be being written.
    const values = end.split(/\r?\n/).at(-2).split(',');
    const row = Object.fromEntries(columns.map((c, i) => [c, values[i]]));
    const at = Date.parse(`${row.time_utc.replace(' ', 'T')}Z`);
    return now - at <= TRACKER_MAX_AGE_MS ? row : null;
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}

// --- Graphics card and emulators ------------------------------------------------------------

const gpuFigures = (percent, used, total, temp) =>
  numberOrNull(percent) === null
    ? null
    : {
        percent: numberOrNull(percent),
        vram_used_mb: numberOrNull(used),
        vram_total_mb: numberOrNull(total),
        temp_c: numberOrNull(temp),
      };

// NVIDIA cards only: their driver comes with nvidia-smi. The first card, if there are more.
async function readGpu({ monitorDir, now, run }) {
  const row = await lastTrackerRow(monitorDir, 'gpu', now);
  if (row) return gpuFigures(row.gpu_pct, row.vram_used_mb, row.vram_total_mb, row.temp_c);
  const out = await run(system32('nvidia-smi.exe'), [
    '--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu',
    '--format=csv,noheader,nounits',
  ]);
  return out ? gpuFigures(...out.split(/\r?\n/)[0].split(',')) : null;
}

// Each running emulator is one MuMuNxDevice.exe.
async function countEmulators({ monitorDir, now, run }) {
  const row = await lastTrackerRow(monitorDir, 'state', now);
  if (row) return numberOrNull(row.emulators);
  const out = await run(system32('tasklist.exe'), [
    '/fi',
    'imagename eq MuMuNxDevice.exe',
    '/fo',
    'csv',
    '/nh',
  ]);
  return out === null ? null : (out.match(/^"MuMuNxDevice\.exe"/gim) || []).length;
}

// How fast MuMu answers: only where the MuMu Health tracker runs.
async function readMumuHealth({ monitorDir, now }) {
  const row = await lastTrackerRow(monitorDir, 'health', now);
  return row && { result: row.result, response_ms: numberOrNull(row.response_ms) };
}

// --- All of it ------------------------------------------------------------------------------

function buildPcLive({
  clock = Date.now,
  cpus = os.cpus,
  statfs = fs.promises.statfs,
  run = runProgram,
  monitorDir = MONITOR_DIR,
  cpuSpan = CPU_SPAN_MS,
} = {}) {
  let lastCpu = null; // { at, idle, total }
  let latest = null; // { at, reading: a promise }

  async function readCpu() {
    const look = () => ({ at: clock(), ...cpuTimes(cpus()) });
    let before = lastCpu;
    if (!before || clock() - before.at > CPU_MAX_SPAN_MS) {
      before = look();
      await new Promise((resolve) => setTimeout(resolve, cpuSpan));
    }
    lastCpu = look();
    return cpuPercent(before, lastCpu);
  }

  async function read(now) {
    const from = { monitorDir, now, run };
    const [drives, cpu, gpu, emulators, mumu] = await Promise.all([
      Promise.all(DRIVE_LETTERS.map((letter) => readDrive(letter, statfs))),
      readCpu(),
      readGpu(from),
      countEmulators(from),
      readMumuHealth(from),
    ]);
    return {
      checked_at: now,
      memory_gb: os.totalmem() / GB,
      memory_free_gb: os.freemem() / GB,
      disks: drives.filter(Boolean),
      cpu_percent: cpu,
      gpu,
      emulators_open: emulators,
      mumu_health: mumu,
    };
  }

  return function pcLive() {
    const now = clock();
    if (!latest || now - latest.at >= KEEP_MS) {
      const mine = { at: now, reading: read(now) };
      // A reading that failed isn't kept: the next one who asks starts a new one.
      mine.reading.catch(() => {
        if (latest === mine) latest = null;
      });
      latest = mine;
    }
    return latest.reading;
  };
}

module.exports = { buildPcLive };
