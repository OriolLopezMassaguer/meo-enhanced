import { candidateTextMatch } from '../../../src/foundation/candidateText';
import type { CustomShortcut } from '../../../src/foundation/editingPreferences';
import type { UiLanguage } from '../../../src/foundation/uiLanguage';
import { customShortcutTitle } from './settingsCatalog';
import type { SlashCommand } from './slashCommands';

// Keep the vocabulary local to editor actions. Both search fields accept initials
// and full syllables without shipping a general-purpose pronunciation database.
const syllables: Record<string, string> = {};
for (const group of [
  'bi闭 de的 wang网 duo多 chang常 jing精 pai排 han含 xue学 dong动 zhen诊 xiu修',
  'an按 ban版 bao保包 ben本 bi比 bian编边 biao标表 bie别 cang藏 cao操 ce侧测 cha查插',
  'chao超 che撤 cheng成 chong重 chu出除处 chuang窗 chun纯 ci磁 cu粗 cun存 cuo错 da打大',
  'dai代带 dan单 dang档当 dao导到 di低 dian点 ding定 duan段断 dui对 er二 fan返 fang方',
  'fen分 fu复附符 gai改 gao高 ge格各割隔 geng更 gong公工共 guan关 guang光 gui规 guo过 hang行航',
  'hao号 hou后 hua化划 huan换 hui回恢 huo或 ji辑级技际 jia加 jian检件键剪简间建健 jiang降 jiao较焦 jie捷节接',
  'jin进今 ju居具 kai开 kang康 kong空 kou口 kuai快块 kuo扩 lan览栏 li例历 lian链 liang亮',
  'lie列 ling另 liu六 lu录路 ma码 mao锚 ming名 mo模默 mu目 nei内 nian年 pan盘',
  'pei配 pi匹 pian片 qi齐期 qian前签 qie切 qu区取 quan全 ren任认 ri日 rong容 ru入',
  'san三 shan删 shang上 she设 sheng升 shi实式时试释示史 shou首 shu树数术 shuang双 si四 sou搜 suo缩索',
  'tai态 ti替体题提 tian添 tiao跳 tie贴 tong同 tu图 tui退 wan完 wei位为尾 wen文 wu五无务误',
  'xia下 xian线显 xiang相向像箱 xiao小销消 xie写斜 xin新 xu序续 xuan选 yang样 yi一移义 yin引隐 ying英应',
  'yong用 you右有邮游 yu与语预 yuan元源 yue月 zai载 ze择则 zhan粘展 zhang章 zhao找 zheng整正 zhi置制址',
  'zhong中 zhou周 zhu注 zhuan转专 zhuang状 zi字自 zui最 zuo作做左'
]) {
  for (const word of group.split(' ')) {
    const spelling = /^[a-z]+/.exec(word)![0];
    for (const character of word.slice(spelling.length)) syllables[character] = spelling;
  }
}

export function actionSpellings(title: string): string[] {
  const words = [...title.replace(/[^\p{Script=Han}a-z0-9]/giu, '')].map(char => syllables[char] ?? char);
  return [words.join(''), words.map(word => word[0]).join('')];
}

export function actionRank(query: string, fields: readonly string[]): number | null {
  let rank = 0;
  for (const term of query.trim().split(/\s+/)) {
    if (!term) continue;
    let best = Infinity;
    for (const [index, value] of fields.entries()) {
      const match = candidateTextMatch(value, term);
      if (match) best = Math.min(best, match.rank + Math.min(index, 10));
    }
    if (!Number.isFinite(best)) return null;
    rank += best;
  }
  return rank;
}

export function customSlashCommands(rules: readonly CustomShortcut[], language: UiLanguage, query: string): SlashCommand[] {
  const result: SlashCommand[] = [];
  for (const rule of rules) {
    const name = customShortcutTitle(rule, language);
    const names = [customShortcutTitle(rule, 'zh-CN'), customShortcutTitle(rule, 'en')];
    if (actionRank(query, [...names, ...actionSpellings(names[0])]) === null) continue;
    result.push({ id: 'custom-' + rule.id, customId: rule.id, label: name, command: name, aliases: [], group: 'text',
      icon: '', zh: '自定义动作', en: 'Custom action', scope: 'inline', insert: '', caret: 0 });
    if (result.length >= 50) break;
  }
  return result;
}
