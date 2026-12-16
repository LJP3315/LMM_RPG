/**
 * 角色主题：每个角色拥有独立的色彩氛围，仅用于前端视觉表现。
 * 所有颜色集中在此处维护，组件通过 CSS 变量消费。
 */

export const DEFAULT_THEME = Object.freeze({
  accent: '#b9a7ff',
  accentStrong: '#e6ddff',
  accentDeep: '#8c78e6',
  accentRgb: '185,167,255',
  accentInk: '#1a1430',
  bg: ['#17132e', '#241b45', '#0c0a1a'],
  glows: ['rgba(124,98,230,.55)', 'rgba(224,124,168,.32)', 'rgba(110,170,240,.25)'],
  cardBg: 'linear-gradient(166deg, #d8cdf0 0%, #8f7cc9 42%, #1f1838 100%)',
  stageBg:
    'linear-gradient(118deg, rgba(50,40,92,.94) 0%, rgba(30,24,58,.86) 52%, rgba(124,98,230,.2) 100%)',
  bubbleBg: 'linear-gradient(135deg, #c9baff, #9d8af0)',
  bubbleText: '#1c1533',
  bubbleBorder: 'rgba(230,221,255,.55)',
  userBubbleShadow: '0 10px 26px rgba(124,98,230,.32)',
});

export const CHARACTER_THEMES = Object.freeze({
  zhixia: Object.freeze({
    accent: '#f7c09a',
    accentStrong: '#ffe5d0',
    accentDeep: '#e2936f',
    accentRgb: '247,192,154',
    accentInk: '#3a1d16',
    bg: ['#2a1726', '#3d2130', '#150d19'],
    glows: ['rgba(244,164,124,.5)', 'rgba(228,118,140,.34)', 'rgba(255,214,170,.2)'],
    cardBg: 'linear-gradient(166deg, #f3dfc6 0%, #d3a486 42%, #3a2630 100%)',
    stageBg:
      'linear-gradient(118deg, rgba(78,42,54,.94) 0%, rgba(48,27,42,.86) 52%, rgba(247,180,138,.22) 100%)',
    bubbleBg: 'linear-gradient(135deg, #fbd0ae, #e99f80)',
    bubbleText: '#3a1c15',
    bubbleBorder: 'rgba(255,229,208,.6)',
    userBubbleShadow: '0 10px 26px rgba(226,147,111,.3)',
  }),
  baiye: Object.freeze({
    accent: '#aacff3',
    accentStrong: '#e6f4ff',
    accentDeep: '#6f9fd6',
    accentRgb: '170,207,243',
    accentInk: '#0e1d35',
    bg: ['#0e1628', '#172746', '#080d19'],
    glows: ['rgba(104,156,230,.48)', 'rgba(92,110,224,.3)', 'rgba(196,228,255,.16)'],
    cardBg: 'linear-gradient(166deg, #dce9f6 0%, #93b4d6 40%, #1e2d4a 100%)',
    stageBg:
      'linear-gradient(118deg, rgba(25,40,70,.94) 0%, rgba(15,25,48,.86) 52%, rgba(122,172,232,.2) 100%)',
    bubbleBg: 'linear-gradient(135deg, #c6e0fa, #86b3e6)',
    bubbleText: '#0f1f38',
    bubbleBorder: 'rgba(214,236,255,.6)',
    userBubbleShadow: '0 10px 26px rgba(111,159,214,.3)',
  }),
  natsume: Object.freeze({
    accent: '#ffbe6f',
    accentStrong: '#ffe6b8',
    accentDeep: '#ea8c3e',
    accentRgb: '255,190,111',
    accentInk: '#3a1d0b',
    bg: ['#271610', '#3d2418', '#150d12'],
    glows: ['rgba(255,165,80,.46)', 'rgba(240,120,80,.3)', 'rgba(255,220,150,.18)'],
    cardBg: 'linear-gradient(160deg, #ffe0a0 0%, #f6ae6a 34%, #8bb6e0 68%, #243650 100%)',
    stageBg:
      'linear-gradient(118deg, rgba(78,44,28,.94) 0%, rgba(46,27,26,.86) 52%, rgba(255,184,104,.22) 100%)',
    bubbleBg: 'linear-gradient(135deg, #ffd08a, #f59d58)',
    bubbleText: '#3a1c0a',
    bubbleBorder: 'rgba(255,231,190,.6)',
    userBubbleShadow: '0 10px 26px rgba(234,140,62,.3)',
  }),
});

/**
 * 首页（视觉小说式选角页）的氛围配置：
 * 仅描述大面积底色与柔光，保持统一的深色基调，避免盖过角色立绘。
 * 聊天页仍使用上面的 CHARACTER_THEMES，互不影响。
 */
export const DEFAULT_ATMOSPHERE = Object.freeze({
  bg: ['#151226', '#201a3a', '#0a0915'],
  light: ['rgba(160, 140, 240, 0.22)', 'rgba(110, 150, 220, 0.12)'],
});

export const CHARACTER_ATMOSPHERES = Object.freeze({
  // 林知夏：奶油白、浅棕与暖粉，背景只留一层微弱的暖光
  zhixia: Object.freeze({
    bg: ['#211619', '#332327', '#130d11'],
    light: ['rgba(255, 214, 178, 0.3)', 'rgba(226, 150, 148, 0.14)'],
  }),
  // 白夜：银白、冰蓝与深紫，冷调月光与克制的蓝紫渐变
  baiye: Object.freeze({
    bg: ['#10132a', '#1b2147', '#090a17'],
    light: ['rgba(198, 224, 255, 0.26)', 'rgba(122, 112, 224, 0.15)'],
  }),
  // 夏目：橙黄、天蓝与奶油，暖调日光加一层淡蓝空气感
  natsume: Object.freeze({
    bg: ['#1f1713', '#2f2620', '#11141e'],
    light: ['rgba(255, 192, 116, 0.28)', 'rgba(128, 180, 232, 0.15)'],
  }),
});

/** 未知角色回退到默认（紫罗兰）主题 */
export function getCharacterTheme(characterId) {
  return CHARACTER_THEMES[characterId] || DEFAULT_THEME;
}

/** 未知角色回退到默认首页氛围 */
export function getCharacterAtmosphere(characterId) {
  return CHARACTER_ATMOSPHERES[characterId] || DEFAULT_ATMOSPHERE;
}

/** 把首页氛围对象转换成可绑定到元素 style 的 CSS 变量表 */
export function atmosphereToCssVars(atmosphere = DEFAULT_ATMOSPHERE) {
  const a = atmosphere || DEFAULT_ATMOSPHERE;
  return {
    '--atmo-bg-1': a.bg[0],
    '--atmo-bg-2': a.bg[1],
    '--atmo-bg-3': a.bg[2],
    '--atmo-light-1': a.light[0],
    '--atmo-light-2': a.light[1],
  };
}

/** 把主题对象转换成可绑定到元素 style 的 CSS 变量表 */
export function themeToCssVars(theme = DEFAULT_THEME) {
  const t = theme || DEFAULT_THEME;
  return {
    '--accent': t.accent,
    '--accent-strong': t.accentStrong,
    '--accent-deep': t.accentDeep,
    '--accent-rgb': t.accentRgb,
    '--accent-ink': t.accentInk,
    '--bg-1': t.bg[0],
    '--bg-2': t.bg[1],
    '--bg-3': t.bg[2],
    '--orb-1': t.glows[0],
    '--orb-2': t.glows[1],
    '--orb-3': t.glows[2],
    '--card-bg': t.cardBg,
    '--stage-bg': t.stageBg,
    '--bubble-bg': t.bubbleBg,
    '--bubble-text': t.bubbleText,
    '--bubble-border': t.bubbleBorder,
    '--user-bubble-shadow': t.userBubbleShadow,
  };
}
