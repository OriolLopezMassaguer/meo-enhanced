// Only built-in rules and the options exposed by the global settings editor.
// Never accept paths, extends, plugins or arbitrary markdownlint options.
export const ruleCodes = [
  'MD001', 'MD003', 'MD004', 'MD005', 'MD007', 'MD009', 'MD010', 'MD011', 'MD012', 'MD013', 'MD014',
  'MD018', 'MD019', 'MD020', 'MD021', 'MD022', 'MD023', 'MD024', 'MD025', 'MD026', 'MD027', 'MD028',
  'MD029', 'MD030', 'MD031', 'MD032', 'MD033', 'MD034', 'MD035', 'MD036', 'MD037', 'MD038', 'MD039',
  'MD040', 'MD041', 'MD042', 'MD043', 'MD044', 'MD045', 'MD046', 'MD047', 'MD048', 'MD049', 'MD050',
  'MD051', 'MD052', 'MD053', 'MD054', 'MD055', 'MD056', 'MD058', 'MD059', 'MD060'
];
export type RuleParameters = Record<string, string | number | boolean>;
export type RuleOverrides = Record<string, false | RuleParameters>;
export type RuleBase = 'recommended' | 'official';
export type RuleProfile = { mode: RuleBase | 'custom'; base: RuleBase; overrides: RuleOverrides };
export type GlobalRules = RuleProfile | Record<string, never>;
const recommended: RuleOverrides = {
  MD013: false, MD024: { siblings_only: true }, MD026: false, MD033: false,
  MD034: false, MD036: false, MD040: false, MD041: false
};

export function ruleProfile(value: GlobalRules = {}): RuleProfile {
  return value.mode ? value as RuleProfile : { mode: 'recommended', base: 'recommended', overrides: {} };
}

export function profileDefaults(profile: RuleProfile): RuleOverrides {
  return (profile.mode === 'custom' ? profile.base : profile.mode) === 'recommended' ? recommended : {};
}

export function effectiveRules(profile: RuleProfile): RuleOverrides {
  return { ...profileDefaults(profile), ...(profile.mode === 'custom' ? profile.overrides : {}) };
}
type Field = boolean | { min: number; max: number; initial: number } | readonly string[];
export const defaultLineLength = 80;
export const ruleFields: Record<string, Record<string, Field>> = {
  MD003: { style: ['consistent', 'atx', 'atx_closed', 'setext', 'setext_with_atx', 'setext_with_atx_closed'] },
  MD004: { style: ['consistent', 'asterisk', 'plus', 'dash', 'sublist'] },
  MD007: { indent: { min: 1, max: 16, initial: 2 }, start_indented: false },
  MD012: { maximum: { min: 0, max: 100, initial: 1 } },
  MD013: { line_length: { min: 1, max: 10000, initial: defaultLineLength }, code_blocks: true, tables: true, headings: true, strict: false },
  MD024: { siblings_only: false },
  MD029: { style: ['one_or_ordered', 'one', 'ordered', 'zero'] },
  MD046: { style: ['consistent', 'fenced', 'indented'] },
  MD048: { style: ['consistent', 'backtick', 'tilde'] },
  MD049: { style: ['consistent', 'asterisk', 'underscore'] },
  MD050: { style: ['consistent', 'asterisk', 'underscore'] },
  MD060: { style: ['any', 'aligned', 'compact', 'tight'] }
};

export function validGlobalRules(value: unknown): value is GlobalRules {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!Object.keys(value).length) return true;
  const { mode, base, overrides } = value as RuleProfile;
  return Object.keys(value).length === 3 && (mode === 'recommended' || mode === 'official' || mode === 'custom')
    && (base === 'recommended' || base === 'official') && validOverrides(overrides);
}

function validOverrides(value: unknown): value is RuleOverrides {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([code, params]) => {
    if (!ruleCodes.includes(code)) return false;
    if (params === false) return true;
    if (!params || typeof params !== 'object' || Array.isArray(params)) return false;
    const fields = ruleFields[code];
    return Object.entries(params).every(([key, next]) => {
      if (!fields || !Object.hasOwn(fields, key)) return false;
      const field = fields[key];
      if (typeof field === 'boolean') return typeof next === 'boolean';
      if ('min' in field) return typeof next === 'number' && Number.isInteger(next) && next >= field.min && next <= field.max;
      return typeof next === 'string' && field.includes(next);
    });
  });
}
