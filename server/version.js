'use strict';

// What is running: the version in package.json and, when the dashboard runs from a git checkout,
// the commit it started from (a downloaded release has none; its version says it all).

const fs = require('fs');
const path = require('path');
const { version } = require('../package.json');

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8').trim();

function commitOf(root) {
  try {
    let gitDir = path.join(root, '.git');
    if (fs.statSync(gitDir).isFile()) gitDir = path.resolve(root, read(gitDir).replace(/^gitdir: /, ''));
    const head = read(gitDir, 'HEAD');
    if (!head.startsWith('ref: ')) return head.slice(0, 7);
    const ref = head.slice(5);
    // A worktree keeps its branches in the main checkout.
    const common = fs.existsSync(path.join(gitDir, 'commondir'))
      ? path.resolve(gitDir, read(gitDir, 'commondir'))
      : gitDir;
    if (fs.existsSync(path.join(common, ref))) return read(common, ref).slice(0, 7);
    const packed = read(common, 'packed-refs').split('\n');
    const line = packed.find((l) => l.endsWith(` ${ref}`));
    return line ? line.slice(0, 7) : null;
  } catch {
    return null;
  }
}

// Read once, at start: what is on disk may be newer than what is running.
const commit = commitOf(path.join(__dirname, '..'));

module.exports = { version, commit, commitOf };
