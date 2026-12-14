'use strict';

// Prints the value for ADMIN_PASSWORD_HASH in .env.
// Usage: node scripts/hash-password.js
//          asks for the password (typing hidden), so it never lands in the shell's history
//        echo <password> | node scripts/hash-password.js
//          reads it from standard input (the installer and set-password script do this)
//        echo <base64 of the UTF-8 password> | node scripts/hash-password.js --base64
//          the setup scripts use this: Windows PowerShell pipes text to programs as ASCII,
//          which would turn letters like "ä" into "?"
//        node scripts/hash-password.js "your chosen password"
//          still works, but the shell keeps the password in its history
const readline = require('readline');
const { hashPassword } = require('../server/api/auth');

function fromStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => resolve(data.replace(/\r?\n$/, '')));
  });
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(question)) process.stdout.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const base64 = process.argv[2] === '--base64';
  let password = base64 ? undefined : process.argv[2];
  if (!password && !process.stdin.isTTY) password = await fromStdin();
  if (base64 && password)
    password = Buffer.from(password.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('utf8');
  if (!password && process.stdin.isTTY) {
    password = await ask('Password: ');
    if (password !== (await ask('Same password again: '))) throw new Error('the two passwords differ');
  }
  if (!password) throw new Error('no password given');
  if (password.length < 8) throw new Error('use at least 8 characters');
  console.log(hashPassword(password));
}

main().catch((err) => {
  console.error(`hash-password: ${err.message}`);
  process.exit(1);
});
