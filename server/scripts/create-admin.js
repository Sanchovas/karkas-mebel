import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { resolveDatabasePath } from '../config.js';
import { openDatabase } from '../db/database.js';
import { AdminExistsError, createAuthService } from '../services/auth.js';
import { adminRepository } from '../db/admins.js';

function usage() {
  return 'Использование: npm run admin:create -- --email admin@example.invalid (пароль читается из stdin)';
}

function parseArgs(argv) {
  let email;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--email' && index + 1 < argv.length) {
      email = argv[++index];
    } else if (arg.startsWith('--email=')) {
      email = arg.slice('--email='.length);
    } else {
      throw new Error(`Неизвестный аргумент: ${arg}. ${usage()}`);
    }
  }
  if (!email) throw new Error(usage());
  return { email };
}

async function readLineFromStream(input) {
  const chunks = [];
  for await (const chunk of input) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  const newline = text.search(/\r?\n/);
  return newline < 0 ? text : text.slice(0, newline);
}

async function readHiddenPassword(prompt) {
  if (!process.stdin.isTTY) {
    process.stdout.write(`${prompt} (stdin)\n`);
    return readLineFromStream(process.stdin);
  }
  process.stdout.write(prompt);
  let muted = new Writable({
    write(_chunk, _encoding, callback) { callback(); },
  });
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
  try {
    return await rl.question('');
  } finally {
    rl.close();
    process.stdout.write('\n');
  }
}

async function main() {
  const { email } = parseArgs(process.argv.slice(2));
  const password = await readHiddenPassword('Пароль администратора:');
  if (process.stdin.isTTY) {
    const repeated = await readHiddenPassword('Повторите пароль:');
    if (password !== repeated) throw new Error('Пароли не совпадают.');
  }
  const db = openDatabase(resolveDatabasePath());
  try {
    const auth = createAuthService({ repository: adminRepository(db) });
    const admin = await auth.createFirstAdmin({ email, password });
    console.log(`Администратор создан: ${admin.email}`);
  } finally {
    db.close();
  }
}

main().catch((error) => {
  if (error instanceof AdminExistsError) console.error(error.message);
  else console.error(error.message || 'Не удалось создать администратора.');
  process.exitCode = 1;
});
