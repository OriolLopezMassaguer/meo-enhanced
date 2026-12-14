import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import type { LintTarget } from '../../../src/foundation/documentIssues';

const chinese: Record<string, string> = {
  MD001: '标题层级跳跃', MD003: '标题样式不统一', MD004: '无序列表标记不统一', MD005: '同级列表缩进不一致',
  MD007: '无序列表缩进不符合规范', MD009: '行尾有多余空格', MD010: '使用了制表符', MD011: '链接文字和地址写反了',
  MD012: '连续空行过多', MD013: '行内容过长', MD014: '示例命令含多余的提示符', MD018: '标题标记后缺少空格',
  MD019: '标题标记后有多余空格', MD020: '成对标题标记内侧缺少空格', MD021: '成对标题标记内侧有多余空格',
  MD022: '标题前后缺少空行', MD023: '标题未顶格', MD024: '标题重复', MD025: '存在多个一级标题',
  MD026: '标题末尾有标点', MD027: '引用标记后有多余空格', MD028: '引用块之间有空行', MD029: '有序列表编号不符合规范',
  MD030: '列表标记后空格数不符合规范', MD031: '代码块前后缺少空行', MD032: '列表前后缺少空行',
  MD033: '使用了内联 HTML', MD034: '网址缺少链接标记', MD035: '分隔线样式不统一', MD036: '使用强调代替标题',
  MD037: '强调标记内侧有空格', MD038: '行内代码两端有空格', MD039: '链接文字两端有空格', MD040: '代码块未标明语言',
  MD041: '文档未以规定的标题开头', MD042: '链接地址为空', MD043: '标题结构不符合要求', MD044: '专有名词拼写不符',
  MD045: '图片缺少替代文本', MD046: '代码块样式不统一', MD047: '文末应保留一个换行', MD048: '代码围栏样式不统一',
  MD049: '斜体标记不统一', MD050: '粗体标记不统一', MD051: '章节链接无效', MD052: '引用的链接或图片未定义',
  MD053: '链接或图片定义重复或未使用', MD054: '链接或图片写法不符合规范', MD055: '表格边界竖线不统一',
  MD056: '表格列数不一致', MD058: '表格前后缺少空行', MD059: '链接文字缺少说明', MD060: '表格列格式不符合规范'
};

export function ruleTitle(item: { code: string; message: string }, language: UiLanguage, side?: LintTarget['fixSide']) {
  if (side && (item.code === 'MD022' || item.code === 'MD032')) {
    const heading = item.code === 'MD022';
    return language === 'zh-CN' ? (heading ? '标题' : '列表') + (side === 'above' ? '上方' : '下方') + '缺少空行'
      : 'Missing blank line ' + side + (heading ? ' heading' : ' list');
  }
  const description = item.message.replace(/^MD\d{3}(?:\/[^:]+)?:\s*/, '').split(' · ')[0];
  return (language === 'zh-CN' && chinese[item.code]) || description || item.code;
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
