// 主题与节日：内置 2026-2030 农历节日硬编码日期表 + 固定公历节日
// 超出年份范围需在此补表（避免引入农历计算库）

const THEMES = {
  default: {
    name: '日常', emoji: '📌', greeting: '',
    vars: { '--bg': '#fffdf5', '--bg2': 'rgba(255,255,255,0.72)', '--header': '#f5ead0', '--accent': '#e8a33d', '--text': '#3d3929', '--muted': '#9a917c', '--border': '#e8dfc8', '--banner-bg': '#e8a33d', '--banner-fg': '#fffdf5' },
  },
  newyear: {
    name: '元旦', emoji: '🎊', greeting: '元旦快乐',
    vars: { '--bg': '#f0f4ff', '--bg2': 'rgba(255,255,255,0.75)', '--header': '#dce4ff', '--accent': '#5b6ee8', '--text': '#2b3150', '--muted': '#7a83a8', '--border': '#ccd6f5', '--banner-bg': '#5b6ee8', '--banner-fg': '#ffffff' },
  },
  spring: {
    name: '春节', emoji: '🧧', greeting: '新春快乐',
    vars: { '--bg': '#fff3ee', '--bg2': 'rgba(255,253,249,0.78)', '--header': '#ffe3d6', '--accent': '#d43a2f', '--text': '#4a2018', '--muted': '#b08a7a', '--border': '#f3d0bf', '--banner-bg': '#d43a2f', '--banner-fg': '#ffe9c8' },
  },
  valentine: {
    name: '情人节', emoji: '💝', greeting: '情人节快乐',
    vars: { '--bg': '#fff2f6', '--bg2': 'rgba(255,255,255,0.78)', '--header': '#ffdce8', '--accent': '#e0558c', '--text': '#4e2437', '--muted': '#b58a9b', '--border': '#f7c9d9', '--banner-bg': '#e0558c', '--banner-fg': '#ffffff' },
  },
  labor: {
    name: '五一', emoji: '🌻', greeting: '劳动节快乐',
    vars: { '--bg': '#fff8ef', '--bg2': 'rgba(255,255,255,0.78)', '--header': '#ffe8cc', '--accent': '#f08c2e', '--text': '#4d3512', '--muted': '#ab9065', '--border': '#f2d4a8', '--banner-bg': '#f08c2e', '--banner-fg': '#ffffff' },
  },
  dragon: {
    name: '端午', emoji: '🐉', greeting: '端午安康',
    vars: { '--bg': '#f0f7f0', '--bg2': 'rgba(255,255,255,0.78)', '--header': '#d9eed9', '--accent': '#3a8f57', '--text': '#1f3d2b', '--muted': '#7d9b86', '--border': '#c4e0c7', '--banner-bg': '#3a8f57', '--banner-fg': '#ffffff' },
  },
  qixi: {
    name: '七夕', emoji: '💌', greeting: '七夕快乐',
    vars: { '--bg': '#f9f0ff', '--bg2': 'rgba(255,255,255,0.78)', '--header': '#eed9f7', '--accent': '#9a4fd1', '--text': '#3a2450', '--muted': '#9a7fb0', '--border': '#e3c8f0', '--banner-bg': '#9a4fd1', '--banner-fg': '#ffffff' },
  },
  midautumn: {
    name: '中秋', emoji: '🌕', greeting: '中秋快乐',
    vars: { '--bg': '#eef2fa', '--bg2': 'rgba(255,255,255,0.78)', '--header': '#d7e0f2', '--accent': '#c99417', '--text': '#2c3a55', '--muted': '#8792ac', '--border': '#c3cfe8', '--banner-bg': '#2c3a55', '--banner-fg': '#f5d78e' },
  },
  national: {
    name: '国庆', emoji: '🇨🇳', greeting: '国庆快乐',
    vars: { '--bg': '#fff5f2', '--bg2': 'rgba(255,255,255,0.78)', '--header': '#ffdcd2', '--accent': '#d0342c', '--text': '#48201a', '--muted': '#b08a7a', '--border': '#f3c9bb', '--banner-bg': '#d0342c', '--banner-fg': '#ffffff' },
  },
  christmas: {
    name: '圣诞', emoji: '🎄', greeting: '圣诞快乐',
    vars: { '--bg': '#f4faf3', '--bg2': 'rgba(255,255,255,0.8)', '--header': '#e2f0e0', '--accent': '#2f7d46', '--text': '#23392a', '--muted': '#7f9b85', '--border': '#c9e2c6', '--banner-bg': '#b3332a', '--banner-fg': '#ffffff' },
  },
  seasonspring: {
    name: '春', emoji: '🌱', greeting: '春回大地',
    vars: { '--bg': '#f2f9ee', '--bg2': 'rgba(255,255,255,0.74)', '--header': '#e2f0dd', '--accent': '#4c9e5f', '--text': '#25381f', '--muted': '#7f9b7a', '--border': '#d3e5cb', '--banner-bg': '#4c9e5f', '--banner-fg': '#ffffff' },
  },
  summer: {
    name: '夏', emoji: '🌻', greeting: '盛夏已至',
    vars: { '--bg': '#eef7f7', '--bg2': 'rgba(255,255,255,0.74)', '--header': '#dcefef', '--accent': '#2a9d8f', '--text': '#1d3a3d', '--muted': '#7fa0a0', '--border': '#c5e2e0', '--banner-bg': '#2a9d8f', '--banner-fg': '#ffffff' },
  },
  autumn: {
    name: '秋', emoji: '🍂', greeting: '秋高气爽',
    vars: { '--bg': '#fdf6e8', '--bg2': 'rgba(255,255,255,0.74)', '--header': '#f6e9cd', '--accent': '#c98a2b', '--text': '#4a3616', '--muted': '#a8906a', '--border': '#ecd9b4', '--banner-bg': '#c98a2b', '--banner-fg': '#ffffff' },
  },
  winter: {
    name: '冬', emoji: '❄️', greeting: '记得添衣',
    vars: { '--bg': '#eef2f8', '--bg2': 'rgba(255,255,255,0.75)', '--header': '#dde6f2', '--accent': '#5b7fb5', '--text': '#2b3550', '--muted': '#8090ab', '--border': '#cdd9ea', '--banner-bg': '#5b7fb5', '--banner-fg': '#ffffff' },
  },
};

// 固定公历节日（月-日 -> [主题id, 名称]）
const FIXED_FESTIVALS = {
  '01-01': ['newyear', '元旦'],
  '02-14': ['valentine', '情人节'],
  '05-01': ['labor', '劳动节'],
  '10-01': ['national', '国庆节'],
  '12-24': ['christmas', '平安夜'],
  '12-25': ['christmas', '圣诞节'],
};

// 农历节日硬编码日期表 2026-2030（超期年份需人工补表）
const LUNAR_FESTIVALS = {
  '2026-02-16': ['spring', '除夕'], '2026-02-17': ['spring', '春节'],
  '2026-06-19': ['dragon', '端午节'], '2026-08-19': ['qixi', '七夕节'], '2026-09-25': ['midautumn', '中秋节'],
  '2027-02-05': ['spring', '除夕'], '2027-02-06': ['spring', '春节'],
  '2027-06-09': ['dragon', '端午节'], '2027-08-08': ['qixi', '七夕节'], '2027-09-15': ['midautumn', '中秋节'],
  '2028-01-25': ['spring', '除夕'], '2028-01-26': ['spring', '春节'],
  '2028-05-28': ['dragon', '端午节'], '2028-08-26': ['qixi', '七夕节'], '2028-10-03': ['midautumn', '中秋节'],
  '2029-02-12': ['spring', '除夕'], '2029-02-13': ['spring', '春节'],
  '2029-06-16': ['dragon', '端午节'], '2029-08-15': ['qixi', '七夕节'], '2029-09-22': ['midautumn', '中秋节'],
  '2030-02-02': ['spring', '除夕'], '2030-02-03': ['spring', '春节'],
  '2030-06-05': ['dragon', '端午节'], '2030-08-05': ['qixi', '七夕节'], '2030-09-12': ['midautumn', '中秋节'],
};

// 24节气：寿星通用公式（21世纪），按年精确计算每个节气公历日期，无需逐年维护
// [月, C值, 节气名]
const SOLAR_TERMS = [
  [1, 5.4055, '小寒'], [1, 20.12, '大寒'],
  [2, 3.87, '立春'], [2, 18.73, '雨水'],
  [3, 5.63, '惊蛰'], [3, 20.646, '春分'],
  [4, 4.81, '清明'], [4, 20.1, '谷雨'],
  [5, 5.52, '立夏'], [5, 21.04, '小满'],
  [6, 5.678, '芒种'], [6, 21.37, '夏至'],
  [7, 7.108, '小暑'], [7, 22.83, '大暑'],
  [8, 7.5, '立秋'], [8, 23.13, '处暑'],
  [9, 7.646, '白露'], [9, 23.042, '秋分'],
  [10, 8.318, '寒露'], [10, 23.438, '霜降'],
  [11, 7.438, '立冬'], [11, 22.36, '小雪'],
  [12, 7.18, '大雪'], [12, 21.94, '冬至'],
];
// 节气名 -> 季节主题
const TERM_SEASON = {
  小寒: 'winter', 大寒: 'winter', 立冬: 'winter', 小雪: 'winter', 大雪: 'winter', 冬至: 'winter',
  立春: 'seasonspring', 雨水: 'seasonspring', 惊蛰: 'seasonspring', 春分: 'seasonspring', 清明: 'seasonspring', 谷雨: 'seasonspring',
  立夏: 'summer', 小满: 'summer', 芒种: 'summer', 夏至: 'summer', 小暑: 'summer', 大暑: 'summer',
  立秋: 'autumn', 处暑: 'autumn', 白露: 'autumn', 秋分: 'autumn', 寒露: 'autumn', 霜降: 'autumn',
};

// 某日期是否为节气日，是则返回节气名
function solarTermFor(dateStr) {
  const y2 = Number(dateStr.slice(0, 4)) % 100;
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  for (const [month, c, name] of SOLAR_TERMS) {
    if (month !== m) continue;
    const day = Math.floor(y2 * 0.2422 + c) - Math.floor(y2 / 4);
    if (d === day) return name;
  }
  return null;
}

// 非节气日按月份归季节（12/1/2冬 3/4/5春 6/7/8夏 9/10/11秋）
function seasonThemeFor(dateStr) {
  const m = Number(dateStr.slice(5, 7));
  if (m >= 3 && m <= 5) return 'seasonspring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'autumn';
  return 'winter';
}

// 返回 [主题id, 节日名] 或 null
function festivalFor(dateStr) {
  const md = dateStr.slice(5);
  if (Object.prototype.hasOwnProperty.call(FIXED_FESTIVALS, md)) return FIXED_FESTIVALS[md];
  if (Object.prototype.hasOwnProperty.call(LUNAR_FESTIVALS, dateStr)) return LUNAR_FESTIVALS[dateStr];
  return null;
}

function themeById(id) {
  return THEMES[id] || THEMES.default;
}

// 应用主题变量到根节点；auto 模式：节日 > 节气（配季节主题）> 按季节，背景随季节持续变化
function applyThemeVars(settings, dateStr) {
  let tid = settings.themeMode || 'auto';
  const isAuto = tid === 'auto';
  const festival = festivalFor(dateStr);
  const term = solarTermFor(dateStr);
  let bannerName = null; // 横幅显示的名称（节日名或节气名）
  if (isAuto) {
    if (festival) { tid = festival[0]; bannerName = festival[1]; }
    else { tid = seasonThemeFor(dateStr); if (term) bannerName = term; }
  } else {
    bannerName = festival ? festival[1] : term;
  }
  const t = themeById(tid);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(t.vars)) root.style.setProperty(k, v);
  if (settings.bgColor) root.style.setProperty('--bg', settings.bgColor);
  return { theme: t, festival, bannerName, term, auto: isAuto };
}
