// SQL enjeksiyon denetimi: functions/ altındaki her prepare() çağrısının SABİT bir metin olmasını zorunlu kılar.
// Kullanıcıdan gelen değerler yalnızca .bind() ile gider. Kullanım: node tools/sql-audit.mjs functions
import fs from 'node:fs';
import path from 'node:path';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
let bad = 0, count = 0;
for (const f of walk(process.argv[2] || 'functions')) {
  const s = fs.readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\.prepare\(/g)) {
    count++;
    const rest = s.slice(m.index + m[0].length), q = rest[0];
    if (!"'`\"".includes(q)) { bad++; console.log(`${f}: prepare() sabit metinle başlamıyor -> ${rest.slice(0, 50)}`); continue; }
    let i = 1;
    while (i < rest.length && !(rest[i] === q && rest[i - 1] !== '\\')) i++;
    if (rest.slice(1, i).includes('${')) { bad++; console.log(`${f}: prepare() içinde interpolasyon var -> ${rest.slice(1, 70)}`); }
    if (!/^\s*\)/.test(rest.slice(i + 1))) { bad++; console.log(`${f}: prepare() metni birleştiriliyor -> ${rest.slice(i, i + 40)}`); }
  }
  if (/\b(?:DB|db)\.(?:exec|dump)\(/.test(s)) { bad++; console.log(`${f}: DB.exec/dump kullanımı`); }
  if (/\beval\(|new Function\(/.test(s)) { bad++; console.log(`${f}: eval/new Function`); }
}
console.log(bad ? `${bad} SORUN` : `TEMİZ: ${count} sorgunun hepsi sabit metin, değerler yalnızca bind ile gidiyor`);
process.exit(bad ? 1 : 0);
