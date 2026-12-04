/* ============================================================
 * 番茄角色 SVG 库（从 prototype.html TomatoSVG 移植，行为一致）
 * 用法：TomatoSVG.getSVG({level, mode, size}) / TomatoSVG.mini({level, mode, size, evil})
 * ============================================================ */
(function (root, factory) {
  root.TomatoSVG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 基础身体（不含表情）
  function bodySvg(size, fill, stroke, cls) {
    const c = 'class="tomato-svg ' + (cls || '') + '"';
    return '<svg ' + c + ' width="' + size + '" height="' + size + '" viewBox="0 0 104 104" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M40 28c-4 6-6 12-6 18 0 4-8 2-11 0" stroke="var(--green-dark)" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.35"/>' +
      '<circle cx="52" cy="56" r="36" fill="' + fill + '" stroke="' + stroke + '" stroke-width="4"/>' +
      '<path d="M52 22l8-14 2 14c-3 3-7 3-10 0z" fill="var(--green)" stroke="' + stroke + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</svg>';
  }

  /* 眼睛：大颗深色眼珠 + 白色轮廓环（参考用户提供样例，深浅色主题通用） */
  function eyes() {
    return '<circle cx="40" cy="52" r="6" fill="#1a1a2e" stroke="#ffffff" stroke-width="1.8"/>' +
      '<circle cx="64" cy="52" r="6" fill="#1a1a2e" stroke="#ffffff" stroke-width="1.8"/>';
  }

  /* 柔软萼片冠：四片萼片向两侧下垂、趴在头顶（像例图那样贴着果肩），中心一支卷曲小茎 */
  const CALYX =
    '<path d="M53 21q0-8 7-10" stroke="var(--stroke)" stroke-width="2.5" stroke-linecap="round" fill="none"/>' +
    '<path d="M50 22q-8-6-15-1 3 9 16 5z" fill="var(--green)" stroke="var(--stroke)" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<path d="M54 22q8-6 15-1-3 9-16 5z" fill="var(--green)" stroke="var(--stroke)" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<path d="M50 22q-14-2-19 8 8 7 20-2z" fill="var(--green)" stroke="var(--stroke)" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<path d="M54 22q14-2 19 8-8 7-20-2z" fill="var(--green)" stroke="var(--stroke)" stroke-width="2.5" stroke-linejoin="round"/>';

  const MOUTHS = {
    // L1 种子：无表情
    seed: '',
    // 中性：白色微笑线 + 深色轮廓衬底（两主题通用）
    smile: '<path d="M44 64q8 7 16 0" style="stroke:#1a1a2e;stroke-width:6" stroke-linecap="round" fill="none"/>' +
      '<path d="M44 64q8 7 16 0" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" fill="none"/>',
    // 专注：抿嘴 + 汗滴
    focus: '<path d="M44 65q4 3 8 0t4 0" stroke="var(--text-1)" stroke-width="2.5" stroke-linecap="round" fill="none"/>' +
      '<path d="M78 42q3 5 0 8t-3-3 3-5z" fill="var(--info-blue)" stroke="none" opacity="0.7"/>',
    // 爆炸：X 眼 + 白底椭圆嘴（深色轮廓，与微笑白嘴画风一致）
    boom: '<path d="M35 48l10 10M45 48l-10 10M59 48l10 10M69 48l-10 10" stroke="var(--text-1)" stroke-width="3.5" stroke-linecap="round"/>' +
      '<ellipse cx="52" cy="72" rx="9" ry="11" fill="#ffffff" stroke="#1a1a2e" stroke-width="2.5"/>' +
      '<ellipse cx="49" cy="69" rx="3" ry="4" fill="rgba(26, 26, 46, 0.12)"/>',
    // 升级：闪亮
    shine: '<path d="M44 66q8 8 16 0" stroke="var(--text-1)" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      '<path d="M52 20l4 8-8 0z" fill="var(--warn)" stroke="var(--stroke)" stroke-width="1.5"/>' +
      '<path d="M30 34l5 6-7 2z" fill="var(--warn)" stroke="var(--stroke)" stroke-width="1.5"/>' +
      '<path d="M76 36l4 7-8 1z" fill="var(--warn)" stroke="var(--stroke)" stroke-width="1.5"/>'
  };

  function getBody(level) {
    if (level === 1) return { fill: '#7ea16a', desc: 'seed' };
    if (level === 2) return { fill: '#8fd694', desc: 'sprout' };
    if (level === 3) return { fill: 'var(--tomato)', desc: 'ripe' };
    if (level === 4) return { fill: 'var(--tomato-hi)', desc: 'glow' };
    return { fill: 'var(--warn)', desc: 'legend' };
  }

  function getSVG(opts) {
    const level = opts.level || 1;
    const mode = opts.mode || 'neutral';
    const size = opts.size || 240;
    const b = getBody(level);
    let fill = b.fill;
    if (mode === 'focus') fill = b.fill;
    if (mode === 'exploded') fill = 'var(--tomato-dark)';

    const c = 'class="tomato-svg ' + (opts.cls || '') + '"';
    let inner = '';
    if (mode === 'exploded') {
      inner = MOUTHS.boom;
    } else {
      inner = eyes();
      // 专注态用抿嘴，其余用微笑（此前两者叠加画出双嘴）
      if (level > 1) inner += mode === 'focus'
        ? '<path d="M44 65q4 3 8 0t4 0" style="stroke:#1a1a2e;stroke-width:5" stroke-linecap="round" fill="none"/>' +
          '<path d="M44 65q4 3 8 0t4 0" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" fill="none"/>'
        : MOUTHS.smile;
      if (mode === 'focus' && level > 1) inner += '<path d="M78 42q3 5 0 8t-3-3 3-5z" fill="var(--info-blue)" stroke="none" opacity="0.7"/>';
    }

    // 阶段装饰只用有明确语义的元素：L2+ 萼片两侧下垂的嫩芽叶，L4/L5 星光
    let decorations = '';
    if (level >= 2) decorations += '<path d="M42 23q-10 0-13 7 8 5 14-3z" fill="var(--green)" stroke="var(--stroke)" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M62 23q10 0 13 7-8 5-14-3z" fill="var(--green)" stroke="var(--stroke)" stroke-width="2" stroke-linejoin="round"/>';
    if (level >= 4) decorations += twinkle(52, 8, '1.6s'); // 发光体：顶部星光
    if (level >= 5) decorations += twinkle(24, 26, '2s') + twinkle(82, 22, '1.8s'); // 传说体：双侧星光

    return '<svg ' + c + ' width="' + size + '" height="' + size + '" viewBox="0 0 104 104" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<circle cx="52" cy="56" r="36" fill="' + fill + '" stroke="var(--stroke)" stroke-width="4"/>' +
      CALYX +
      decorations + inner + '</svg>';
  }

  /* 四芒星光（发光体/传说体）：线条语义清晰，透明度呼吸闪烁 */
  function twinkle(x, y, dur) {
    return '<path d="M' + x + ' ' + (y - 5) + 'v10M' + (x - 5) + ' ' + y + 'h10" stroke="var(--warn)" stroke-width="2.5" stroke-linecap="round">' +
      '<animate attributeName="opacity" values="1;0.25;1" dur="' + dur + '" repeatCount="indefinite"/></path>';
  }

  function evilSvg(size) {
    const c = 'class="tomato-svg evil-tomato"';
    return '<svg ' + c + ' width="' + size + '" height="' + size + '" viewBox="0 0 104 104" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M40 28c-4 6-6 12-6 18 0 4-8 2-11 0" stroke="var(--green-dark)" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.35"/>' +
      '<circle cx="52" cy="56" r="36" fill="var(--tomato-dark)" stroke="var(--stroke)" stroke-width="4"/>' +
      // 炸毁版叶子：焦黑断裂的小茎 + 枯萎下垂残叶（替换原本完整的三角叶）
      '<path d="M52 22q0-6-4-9" stroke="#044d3e" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      '<path d="M48 13q-6-2-8 2 4 4 8-2z" fill="#044d3e" stroke="var(--stroke)" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M52 22l1-5M53 17l3-3" stroke="#044d3e" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M35 48l8 8M43 48l-8 8M61 48l8 8M69 48l-8 8" stroke="var(--stroke)" stroke-width="3.5" stroke-linecap="round"/>' +
      '<path d="M40 68q12-8 24 0" stroke="var(--stroke)" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      '</svg>';
  }

  /* 悬浮窗小番茄（含小挂钟） */
  function mini(opts) {
    const size = opts.size || 56;
    return '<div class="mini-wrap" style="width:' + size + 'px">' +
      (opts.evil
        ? '<div class="evil-badge">' + opts.evilCount + '</div>'
        : '') +
      '<div class="mini-tomato">' + evilOrNormal(opts) + '</div>' +
      '<div class="mini-time">' + opts.timeText + '</div>' +
      '</div>';
  }

  function evilOrNormal(opts) {
    if (opts.evil) return evilSvg(size);
    return getSVG({ level: opts.level || 1, mode: opts.mode || 'neutral', size });
  }

  return { getSVG, evilSvg, mini, MOUTHS, getBody };
});
