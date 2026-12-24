import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve('.next/static/chunks');
// Общий редактор задач добавил около 18 КиБ gzip, Discovery Board и DoR ещё 26,
// релизы и клиентская подпись ещё 14. Полноценный Markdown-рендер вики с таблицами,
// заголовками и якорями добавил около 46 КиБ gzip. Экран проекта с меню сроков,
// ретраями видов и доступными тач-зонами Ганта добавил ещё около 7 КиБ, поэтому
// бюджет поднят до 970.
// Общая шапка досок и локальное переключение видов добавили около 7 КиБ gzip,
// общий фильтр периода, отметка свежести и единые пустые состояния ещё около 16.
// Единая колонка и карточка досок (R&D перешла на общий TaskCard) ещё около 14.
// Мобильные нижние шторки (карточка, сроки, спринты, вики, мессенджер) ещё около 8,
// мобильные страницы задач и пейджер досок ещё около 7.
const limitKiB = 1020;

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
