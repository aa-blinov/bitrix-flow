import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve('.next/static/chunks');
// Общий раздел спринтов добавил доску по статусам и вырос до 762 КБ gzip.
const limitKiB = 770;

if (!fs.existsSync(root)) {
  console.error('Сначала собери приложение: npm run build');
  process.exit(1);
}

let raw = 0;
let gzip = 0;
let files = 0;
for (const name of fs.readdirSync(root)) {
  const file = path.join(root, name);
  if (!fs.statSync(file).isFile() || !/\.(js|css)$/.test(name)) continue;
  const body = fs.readFileSync(file);
  raw += body.length;
  gzip += zlib.gzipSync(body).length;
  files += 1;
}

const gzipKiB = Math.ceil(gzip / 1024);
console.log(
  `Клиентские chunks: ${files} файлов, ${Math.ceil(raw / 1024)} KiB, gzip ${gzipKiB} KiB`,
);
if (gzipKiB > limitKiB) {
  console.error(`Бюджет превышен: ${gzipKiB} KiB > ${limitKiB} KiB`);
  process.exit(1);
}
