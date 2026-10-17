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
      '<circle cx="38" cy="46" r="7" fill="rgba(255,255,255,0.35)"/>' +
      '<path d="M52 22l8-14 2 14c-3 3-7 3-10 0z" fill="var(--green)" stroke="' + stroke + '" stroke-width="3" stroke-linejoin="round"/>' +
      '</svg>';
  }

  function eyes(color, stroke) {
    return '<circle cx="40" cy="52" r="5.5" fill="' + color + '" stroke="' + stroke + '" stroke-width="2"/>' +
      '<circle cx="64" cy="52" r="5.5" fill="' + color + '" stroke="' + stroke + '" stroke-width="2"/>';
  }

  const MOUTHS = {
    // L1 种子：无表情
    seed: '',
    // 中性：微笑
    smile: '<path d="M44 64q8 7 16 0" stroke="var(--text-1)" stroke-width="3" stroke-linecap="round" fill="none"/>',
    // 专注：抿嘴 + 汗滴
    focus: '<path d="M44 65q4 3 8 0t4 0" stroke="var(--text-1)" stroke-width="2.5" stroke-linecap="round" fill="none"/>' +
      '<path d="M78 42q3 5 0 8t-3-3 3-5z" fill="var(--info-blue)" stroke="none" opacity="0.7"/>',
    // 爆炸：X 眼
    boom: '<path d="M35 48l10 10M45 48l-10 10M59 48l10 10M69 48l-10 10" stroke="var(--text-1)" stroke-width="3.5" stroke-linecap="round"/>' +
      '<ellipse cx="52" cy="72" rx="9" ry="11" fill="var(--tomato-dark)" stroke="var(--stroke)" stroke-width="2.5"/>' +
      '<ellipse cx="49" cy="69" rx="3" ry="4" fill="rgba(255,255,255,0.3)"/>',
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
    } else if (level === 1) {
      inner = mode === 'focus'
        ? '<circle cx="40" cy="52" r="4" fill="var(--text-1)"/><circle cx="64" cy="52" r="4" fill="var(--text-1)"/><path d="M46 66h12" stroke="var(--text-1)" stroke-width="2.5" stroke-linecap="round"/>'
        : '<circle cx="40" cy="52" r="4" fill="var(--text-1)"/><circle cx="64" cy="52" r="4" fill="var(--text-1)"/>';
    } else {
      inner = eyes('var(--bg)', 'var(--stroke)');
      inner += MOUTHS.smile;
      if (mode === 'focus') inner += '<path d="M78 42q3 5 0 8t-3-3 3-5z" fill="var(--info-blue)" stroke="none" opacity="0.7"/>';
    }

    let decorations = '';
    if (level >= 2) decorations += '<circle cx="52" cy="24" r="2" fill="var(--green-dark)"/>';
    if (level >= 3) decorations += '<path d="M30 42q-6 4-2 9" stroke="var(--green-dark)" stroke-width="2" stroke-linecap="round" fill="none" opacity="0.4"/>';
    if (level >= 4) decorations += '<circle cx="52" cy="14" r="3" fill="var(--warn)" opacity="0.9"><animate attributeName="opacity" values="0.9;0.3;0.9" dur="1.6s" repeatCount="indefinite"/></circle>';
    if (level >= 5) decorations += '<circle cx="24" cy="30" r="2.5" fill="var(--warn)" opacity="0.7"><animate attributeName="opacity" values="0.7;0.2;0.7" dur="2s" repeatCount="indefinite"/></circle><circle cx="82" cy="26" r="2" fill="var(--warn)" opacity="0.6"><animate attributeName="opacity" values="0.6;0.2;0.6" dur="1.8s" repeatCount="indefinite"/></circle>';

    return '<svg ' + c + ' width="' + size + '" height="' + size + '" viewBox="0 0 104 104" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M40 28c-4 6-6 12-6 18 0 4-8 2-11 0" stroke="var(--green-dark)" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.35"/>' +
      '<circle cx="52" cy="56" r="36" fill="' + fill + '" stroke="var(--stroke)" stroke-width="4"/>' +
      '<circle cx="38" cy="46" r="7" fill="rgba(255,255,255,0.35)"/>' +
      '<path d="M52 22l8-14 2 14c-3 3-7 3-10 0z" fill="var(--green)" stroke="var(--stroke)" stroke-width="3" stroke-linejoin="round"/>' +
      decorations + inner + '</svg>';
  }

  function evilSvg(size) {
    const c = 'class="tomato-svg evil-tomato"';
    return '<svg ' + c + ' width="' + size + '" height="' + size + '" viewBox="0 0 104 104" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M40 28c-4 6-6 12-6 18 0 4-8 2-11 0" stroke="var(--green-dark)" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.35"/>' +
      '<circle cx="52" cy="56" r="36" fill="var(--tomato-dark)" stroke="var(--stroke)" stroke-width="4"/>' +
      '<circle cx="38" cy="46" r="7" fill="rgba(255,255,255,0.15)"/>' +
      '<path d="M52 22l8-14 2 14c-3 3-7 3-10 0z" fill="#044d3e" stroke="var(--stroke)" stroke-width="3" stroke-linejoin="round"/>' +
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
