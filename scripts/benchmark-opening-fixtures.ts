import fs from 'node:fs';
import path from 'node:path';

// Include the probe added by benchmark-vscode-opening.cjs in the target size.
// The character count of a 50 MiB ASCII fixture can exceed VS Code's sync limit.
const probeBytes = Buffer.byteLength('Opening probe\n\n**Rendered marker**\n\n');
fs.mkdirSync('.local', { recursive: true });
const directory = fs.mkdtempSync('.local/opening-fixtures-');
// Vary the body as well as each heading. This control has no reusable
// chapters and still exercises tables, math, fenced code and inline marks.
if (process.argv.includes('--unique-rich')) {
  const file = path.join(directory, 'unique-rich.md');
  const fd = fs.openSync(file, 'wx');
  let bytes = 0;
  try {
    const write = (value: string) => { bytes += fs.writeSync(fd, value); };
    write('# Report\n\n```mermaid\nflowchart LR\n  A[Start] --> B{Ready}\n  B --> C[Read]\n  B --> D[Wait]\n```\n\n');
    for (let i = 1; bytes < 50 * 1024 * 1024; ++i) {
      const lines = [`## 第 ${i} 章\n`, '$$', `S_{${i}} = \\sum_{j=1}^{${i}} x_j`, '$$\n',
        '| Item | Status | Count |', '| --- | --- | ---: |'];
      for (let j = 1; j <= 4; ++j) lines.push(`| ${i}-${j} | 完成 | ${i * j} |`);
      lines.push('', '```typescript', `const result${i} = Math.sqrt(${i});`, '```\n');
      for (let j = 1; j <= 12; ++j) lines.push(`第 **${i}** 章第 ${j} 条记录，校验编号 \`${(i * 31 + j) ** 2}\`。请核对[记录 ${i}-${j}](#item-${i}-${j})的状态，保留原始数据和处理步骤。\n`);
      write(lines.join('\n') + '\n');
    }
  } finally { fs.closeSync(fd); }
  console.log(file, bytes, 'bytes before adding the rich probe');
  process.exit(0);
}
for (const [name, size, unit] of [
  ['50mb', 50_000_000, 'ordinary editor text and the rest of this paragraph. '],
  ['50m-cn', 50 * 1024 * 1024, '文档中包含中文段落，用于测量真实打开和编辑速度。']
] as const) {
  const file = path.join(directory, name + '.md');
  const fd = fs.openSync(file, 'wx');
  try {
    let remaining = size - probeBytes;
    for (let i = 0; remaining > 0; ++i) {
      const length = Math.min(1000, remaining);
      const start = (i % 50 === 0 ? '## Chapter ' + (i / 50) + '\n\n' : '') + 'Paragraph ' + i + ' contains **Markdown** and ';
      const line = start + unit.repeat(Math.floor((length - 2 - start.length) / Buffer.byteLength(unit)));
      const chunk = Buffer.from(line + ' '.repeat(length - 2 - Buffer.byteLength(line)) + '\n\n');
      fs.writeFileSync(fd, chunk);
      remaining -= chunk.length;
    }
  } finally { fs.closeSync(fd); }
  console.log(file, fs.statSync(file).size + probeBytes, 'bytes including probe');
}
