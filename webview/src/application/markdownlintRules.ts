import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import type { LintTarget } from '../../../src/foundation/documentIssues';

export const chinese: Record<string, readonly [title: string, guidance: string]> = {
  MD001: ['标题层级跳跃', '增加标题层级时，每次只加一级。'],
  MD003: ['标题样式不统一', '统一使用井号标题或下划线标题。'],
  MD004: ['无序列表标记不统一', '同级列表请使用相同的标记，如 -、+ 或 *。'],
  MD005: ['同级列表缩进不一致', '把这一项和同级列表项对齐。'],
  MD007: ['无序列表缩进不符合规范', '调整列表标记前的空格数。'],
  MD009: ['行尾有多余空格', '去掉行尾多余的空格，注意保留有意的换行。'],
  MD010: ['使用了制表符', '用空格替换制表符。'],
  MD011: ['链接文字和地址写反了', '请写成 [链接文字](地址)。'],
  MD012: ['连续空行过多', '删去多余的空行。'],
  MD013: ['行内容过长', '在合适的位置换行。'],
  MD014: ['示例命令含多余的提示符', '如果示例只有命令，去掉行首的 $ 提示符。'],
  MD018: ['标题标记后缺少空格', '在 # 和标题文字之间加一个空格。'],
  MD019: ['标题标记后有多余空格', '在 # 和标题文字之间只留一个空格。'],
  MD020: ['成对标题标记内侧缺少空格', '在标题文字和两侧的 # 之间各留一个空格。'],
  MD021: ['成对标题标记内侧有多余空格', '在标题文字和两侧的 # 之间各留一个空格。'],
  MD022: ['标题前后缺少空行', '用空行隔开标题和相邻内容。'],
  MD023: ['标题未顶格', '去掉标题行开头的缩进。'],
  MD024: ['标题重复', '换一个能区分这两个章节的标题。'],
  MD025: ['存在多个一级标题', '只保留一个主标题，其他标题改为下级标题。'],
  MD026: ['标题末尾有标点', '去掉标题末尾的标点。'],
  MD027: ['引用标记后有多余空格', '在 > 和引用文字之间只留一个空格。'],
  MD028: ['引用块之间有空行', '如果要在同一段引用中分段，在空行上也写一个 >。'],
  MD029: ['有序列表编号不符合规范', '统一列表的编号方式。'],
  MD030: ['列表标记后空格数不符合规范', '调整列表标记和正文之间的空格数。'],
  MD031: ['代码块前后缺少空行', '用空行隔开代码块和相邻内容。'],
  MD032: ['列表前后缺少空行', '用空行隔开列表和相邻内容。'],
  MD033: ['使用了内联 HTML', '尽量用 Markdown 语法替代 HTML 标签。'],
  MD034: ['网址缺少链接标记', '用尖括号包住网址，或写成 [链接文字](网址)。'],
  MD035: ['分隔线样式不统一', '统一分隔线的符号和长度。'],
  MD036: ['使用强调代替标题', '用 # 标记标题，避免只用加粗或斜体。'],
  MD037: ['强调标记内侧有空格', '让强调标记紧贴文字。'],
  MD038: ['行内代码两端有空格', '去掉反引号内侧多余的空格。'],
  MD039: ['链接文字两端有空格', '去掉方括号内侧多余的空格。'],
  MD040: ['代码块未标明语言', '在代码块开头的标记后写上语言名，如 js 或 python。'],
  MD041: ['文档未以规定的标题开头', '检查文档开头的标题位置和层级。'],
  MD042: ['链接地址为空', '在圆括号里填入链接地址。'],
  MD043: ['标题结构不符合要求', '检查标题的内容、层级和顺序。'],
  MD044: ['专有名词拼写不符', '按项目规定的大小写书写专有名词。'],
  MD045: ['图片缺少替代文本', '在图片的方括号里简要描述图片内容。'],
  MD046: ['代码块样式不统一', '统一使用缩进或围栏标记代码块。'],
  MD047: ['文末应保留一个换行', '在最后一行末尾换行一次，删去多余的空行。'],
  MD048: ['代码围栏样式不统一', '统一使用反引号或波浪号标记代码块。'],
  MD049: ['斜体标记不统一', '统一使用 * 或 _ 标记斜体。'],
  MD050: ['粗体标记不统一', '统一使用 ** 或 __ 标记粗体。'],
  MD051: ['章节链接无效', '检查链接中 # 后的内容是否对应文档里的标题或锚点。'],
  MD052: ['引用的链接或图片未定义', '检查引用名称，或补上对应的地址定义。'],
  MD053: ['链接或图片定义重复或未使用', '检查是否有重复或未被引用的定义。'],
  MD054: ['链接或图片写法不符合规范', '按项目要求调整链接或图片的写法。'],
  MD055: ['表格边界竖线不统一', '统一每行开头和结尾的竖线写法。'],
  MD056: ['表格列数不一致', '检查这一行的单元格数是否与表头一致。'],
  MD058: ['表格前后缺少空行', '用空行隔开表格和相邻内容。'],
  MD059: ['链接文字缺少说明', '用能说明链接目标的文字代替“点击这里”等笼统说法。'],
  MD060: ['表格列格式不符合规范', '检查竖线的位置和两侧的空格。']
};

export function ruleTitle(item: { code: string; message: string }, language: UiLanguage, side?: LintTarget['fixSide']) {
  if (side && (item.code === 'MD022' || item.code === 'MD032')) {
    const heading = item.code === 'MD022';
    return language === 'zh-CN' ? (heading ? '标题' : '列表') + (side === 'above' ? '上方' : '下方') + '缺少空行'
      : 'Missing blank line ' + side + (heading ? ' heading' : ' list');
  }
  const title = language === 'zh-CN' && chinese[item.code.split('/')[0]]?.[0];
  if (title) return title;
  const description = item.message.replace(/^MD\d{3}(?:\/[^:]+)?:\s*/, '').split(' · ')[0];
  return description || item.code;
}

const styles = new Map([
  ['atx', '行首加 #'], ['atx_closed', '首尾都加 #'], ['setext', '标题下加一行 = 或 -'],
  ['dash', '-'], ['plus', '+'], ['asterisk', '*'], ['underscore', '_'],
  ['indented', '缩进式代码块'], ['fenced', '围栏式代码块'], ['tilde', '波浪号'], ['backtick', '反引号']
]);

// Interpret only known engine details. Document text (names, anchors, etc.) stays literal.
function ruleGuidance(code: string, detail: string): string {
  const counts = /^Expected: (\d+(?: or \d+)?); Actual: (\d+)(?:; .*)?$/.exec(detail);
  if (counts) {
    const expected = counts[1].replace(' or ', ' 或 '), actual = counts[2];
    switch (code) {
      case 'MD005': case 'MD007': return `应缩进 ${expected} 个空格，当前缩进了 ${actual} 个。`;
      case 'MD009': case 'MD030': return `应保留 ${expected} 个空格，当前有 ${actual} 个。`;
      case 'MD012': return `最多保留 ${expected} 个空行，当前有 ${actual} 个。`;
      case 'MD013': return `本行有 ${actual} 个字符，超过了 ${expected} 个字符的限制。`;
      case 'MD022': return `需要 ${expected} 个空行，当前有 ${actual} 个。`;
      case 'MD029': return `请把这一项的编号从 ${actual} 改为 ${expected}。`;
      case 'MD056': return `应有 ${expected} 列，这一行有 ${actual} 列。`;
    }
  }
  const levels = /^Expected: h([1-6]); Actual: h([1-6])$/.exec(detail);
  if (code === 'MD001' && levels) return `这里应使用 ${levels[1]} 级标题（${'#'.repeat(+levels[1])}），当前是 ${levels[2]} 级。`;
  const values = /^Expected: (.+); Actual: (.+)$/.exec(detail);
  if (values && ['MD003', 'MD004', 'MD046', 'MD048', 'MD049', 'MD050'].includes(code)) {
    const expected = styles.get(values[1]), actual = styles.get(values[2]);
    if (expected && actual) {
      const count = code === 'MD050' ? 2 : 1;
      return `应使用“${expected.repeat(count)}”，当前是“${actual.repeat(count)}”。`;
    }
  }
  if (code === 'MD055') {
    const pipe = /; (Missing|Unexpected) (leading|trailing) pipe$/.exec(detail);
    if (pipe) return `请在行${pipe[2] === 'leading' ? '首' : '尾'}${pipe[1] === 'Missing' ? '补上' : '去掉'}竖线。`;
  }
  if (values && ['MD035', 'MD043', 'MD044', 'MD051'].includes(code)) {
    return code === 'MD043' && values[2] === '[End of file]' ? `文末缺少标题“${values[1]}”。` : `应为“${values[1]}”，当前是“${values[2]}”。`;
  }
  if (code === 'MD010' && /^Column: \d+$/.test(detail)) return `把第 ${detail.slice('Column: '.length)} 列的制表符换成空格。`;
  if (code === 'MD026' && detail.startsWith('Punctuation: ')) return `去掉标题末尾的 ${detail.slice('Punctuation: '.length)}。`;
  if (code === 'MD033' && detail.startsWith('Element: ')) return `尽量用 Markdown 语法替代 <${detail.slice('Element: '.length)}> 标签。`;
  const reference = /^(Missing|Duplicate|Unused) link or image reference definition: "(.+)"$/.exec(detail);
  if (reference && (code === 'MD052' || code === 'MD053')) {
    const name = reference[2];
    if (reference[1] === 'Missing') return `请补上“${name}”的地址定义，或检查引用名称。`;
    return reference[1] === 'Duplicate' ? `“${name}”有多处定义，请只保留一处。` : `文档中没有引用“${name}”。`;
  }
  if (code === 'MD060') {
    const pipe = /^Table pipe (?:has extra space|has space|is missing space) to the (left|right) for style "(compact|tight)"$/.exec(detail);
    if (pipe) return `竖线${pipe[1] === 'left' ? '左' : '右'}侧${pipe[2] === 'tight' ? '不留空格' : '应留一个空格'}。`;
    if (detail.startsWith('Table pipe does not align with header')) return '将这条竖线与表头对应的竖线对齐。';
  }
  return chinese[code][1];
}

export function chineseLintTooltip(item: { source?: string; code?: string; message: string; fixSide?: LintTarget['fixSide'] }) {
  if (item.source !== 'markdownlint') return;
  const code = /^(MD\d{3})(?=\/|:|$)/.exec(item.code || item.message)?.[1];
  if (!code || !chinese[code]) return;
  const separator = item.message.indexOf(' · ');
  const detail = separator < 0 ? / \[(.+)\]$/.exec(item.message)?.[1] ?? '' : item.message.slice(separator + 3);
  const side = item.fixSide ?? (detail.endsWith('; Above') ? 'above' : detail.endsWith('; Below') ? 'below' : undefined);
  const title = ruleTitle({ code, message: item.message }, 'zh-CN', side);
  return `${title}（${code}）\n${ruleGuidance(code, detail)}`;
}

// Only preselect narrow whitespace changes. Trailing spaces can encode hard breaks.
const preselected = new Set(['MD012', 'MD019', 'MD047']);
export function groupFixes(items: readonly (LintTarget & { message: string })[], language: UiLanguage) {
  const groups = new Map<string, { title: string; selected: boolean; targets: LintTarget[] }>();
  for (const item of items) {
    const { code, from, to, resultIndex, fixSide } = item;
    const group = groups.get(code) ?? { title: ruleTitle(item, language), selected: preselected.has(code), targets: [] };
    group.targets.push({ code, from, to, resultIndex, fixSide });
    groups.set(code, group);
  }
  return groups;
}
