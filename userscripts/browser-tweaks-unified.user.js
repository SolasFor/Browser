// ==UserScript==
// @name         Browser Tweaks — Ubuntu Light + YouTube
// @namespace    https://github.com/SolasFor/Browser
// @version      1.4.1
// @description  Выбор шрифта для чтения, инструменты браузера и модули YouTube в единой панели
// @author       SolasFor
// @homepageURL  https://github.com/SolasFor/Browser
// @supportURL   https://github.com/SolasFor/Browser/issues
// @updateURL    https://raw.githubusercontent.com/SolasFor/Browser/main/userscripts/browser-tweaks-unified.user.js
// @downloadURL  https://raw.githubusercontent.com/SolasFor/Browser/main/userscripts/browser-tweaks-unified.user.js
// @resource     ubuntuFont https://raw.githubusercontent.com/SolasFor/Browser/main/fonts/Ubuntu%20Light.woff2
// @match        *://*/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_getResourceURL
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      translate.googleapis.com
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // ==========================================
    // 0. КОНСТАНТЫ, СРЕДА И МЕНЕДЖЕР СТИЛЕЙ
    // ==========================================

    const SCRIPT_VERSION = '1.4.1';
    const FONT_URL = 'https://raw.githubusercontent.com/SolasFor/Browser/main/fonts/Ubuntu%20Light.woff2';
    const FONT_ENABLED_KEY = 'unifiedUbuntuLightEnabled';
    const FONT_FAMILY_KEY = 'bt_font_family';
    const FONT_EXCLUDED_KEY = 'unifiedUbuntuLightExcludedHosts';
    const FONT_INTENSITY_KEY = 'unifiedUbuntuLightIntensity';
    const FONT_SITE_INTENSITY_KEY = 'unifiedUbuntuLightSiteIntensity';

    const GLOBAL_SETTINGS_KEY = 'bt_global_settings';
    const PANEL_HOTKEY_KEY = 'bt_panel_hotkey';

    const YT_SETTINGS_KEY = 'bt_youtube_settings';
    const YT_QUALITY_KEY = 'bt_youtube_quality';
    const YT_SPEED_STEP_KEY = 'bt_youtube_speed_step';
    const YT_CHANNEL_SPEEDS_KEY = 'bt_youtube_channel_speeds';
    const PANEL_POS_KEY = 'bt_panel_position';
    const TRANSLATION_CACHE_KEY = 'bt_translation_cache';
    const MIGRATION_KEY = 'bt_migrated_v110';

    // Ключи прошлых версий (localStorage) для автоматической миграции
    const LEGACY_KEYS = {
        settings: 'retube_clone_settings',
        pos: 'retube_clone_position',
        quality: 'retube_clone_quality',
        speedStep: 'retube_clone_speed_step',
        cache: 'retube_clone_translation_cache'
    };

    const host = location.hostname.toLowerCase().replace(/\.+$/, '');
    const isTopWindow = (() => {
        try { return window.top === window.self; } catch (_) { return false; }
    })();
    const isYouTube = /(^|\.)youtube\.com$/i.test(host) && !/^\/embed\b/i.test(location.pathname || '');

    const managedStyles = new Map();

    function setManagedStyle(id, cssText) {
        removeManagedStyle(id);
        if (!cssText) return;
        let handle = null;
        try {
            if (typeof GM_addStyle === 'function') handle = GM_addStyle(cssText);
        } catch (_) {}
        if (!handle) {
            const styleEl = document.createElement('style');
            styleEl.textContent = cssText;
            (document.head || document.documentElement).appendChild(styleEl);
            handle = styleEl;
        }
        if (handle && handle.dataset) handle.dataset.btStyle = id;
        managedStyles.set(id, handle);
    }

    function removeManagedStyle(id) {
        const handle = managedStyles.get(id);
        if (handle) {
            if (typeof handle.remove === 'function') handle.remove();
            else if (handle.parentNode) handle.parentNode.removeChild(handle);
            managedStyles.delete(id);
        }
        document.querySelectorAll(`style[data-bt-style="${id}"]`).forEach(el => el.remove());
    }

    function gmGet(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') {
                const val = GM_getValue(key, fallback);
                return val === undefined ? fallback : val;
            }
        } catch (_) {}
        return fallback;
    }

    function gmSet(key, value) {
        try {
            if (typeof GM_setValue === 'function') GM_setValue(key, value);
        } catch (_) {}
    }

    // ==========================================
    // 1. ШРИФТ ДЛЯ ЧТЕНИЯ
    // ==========================================

    function resolveFontSource() {
        try {
            if (typeof GM_getResourceURL === 'function') {
                const cachedUrl = GM_getResourceURL('ubuntuFont', false);
                if (cachedUrl && typeof cachedUrl === 'string') {
                    return `url("${cachedUrl}") format("woff2"), url("${FONT_URL}") format("woff2")`;
                }
            }
        } catch (_) {}
        return `url("${FONT_URL}") format("woff2")`;
    }

    let fontEnabled = Boolean(gmGet(FONT_ENABLED_KEY, true));
    const DEFAULT_FONT = 'Ubuntu Light';
    const FONT_CHOICES = [DEFAULT_FONT, 'system-ui', 'Segoe UI', 'Arial', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman'];

    // Настройка приходит и из JSON. Разрешаем одно имя, без CSS-правил и URL.
    function normalizeFontName(raw) {
        if (typeof raw !== 'string') return '';
        const name = raw.trim().replace(/^(["'])(.+)\1$/, '$2').trim().replace(/ +/g, ' ');
        if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M} _+.'()\-]{0,79}$/u.test(name)) return '';
        return FONT_CHOICES.find(item => item.toLowerCase() === name.toLowerCase()) || name;
    }

    let fontFamily = normalizeFontName(gmGet(FONT_FAMILY_KEY, DEFAULT_FONT)) || DEFAULT_FONT;

    function fontStack(family = fontFamily) {
        if (family === DEFAULT_FONT) return '"Ubuntu Light Custom", "Ubuntu", system-ui, sans-serif';
        if (family === 'system-ui') return 'system-ui, sans-serif';
        return `"${family}", system-ui, sans-serif`;
    }

    // document.fonts.check() возвращает true даже для отсутствующего семейства.
    // Проверяем выбранное имя с двумя разными резервными шрифтами.
    function canRenderFamily(family) {
        if (family === DEFAULT_FONT || family === 'system-ui') return true;
        const ctx = document.createElement('canvas').getContext('2d');
        if (!ctx) return false;
        const width = fallback => {
            ctx.font = `40px "${family}", ${fallback}`;
            return ctx.measureText('WiMgj01234').width;
        };
        return width('monospace') === width('serif');
    }

    function normalizeHostInput(raw) {
        if (typeof raw !== 'string') return '';
        let val = raw.trim().toLowerCase();
        if (!val) return '';
        val = val.replace(/^\*\./, '').replace(/^\.+/, '');
        try {
            const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(val) ? val : 'https://' + val;
            const url = new URL(candidate);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
            const parsed = url.hostname.replace(/\.+$/, '').replace(/^\.+/, '');
            if (!/^\[[a-f0-9:]+\]$/.test(parsed) && !/^[a-z0-9._-]+$/.test(parsed)) return '';
            if (!parsed || /\s/.test(parsed) || parsed.includes('..')) return '';
            if (parsed !== 'localhost' && !parsed.includes('.') && !parsed.startsWith('[')) return '';
            return parsed;
        } catch (_) {
            return '';
        }
    }

    const getExcludedHosts = () => {
        const list = gmGet(FONT_EXCLUDED_KEY, []);
        if (!Array.isArray(list)) return [];
        const seen = new Set();
        const result = [];
        for (let i = 0; i < list.length; i++) {
            const item = typeof list[i] === 'string' ? list[i].trim().toLowerCase() : '';
            if (item && !seen.has(item)) {
                seen.add(item);
                result.push(item);
            }
        }
        return result;
    };
    let fontIntensity = gmGet(FONT_INTENSITY_KEY, 'soft') === 'strong' ? 'strong' : 'soft';

    function getSiteIntensityMap() {
        const raw = gmGet(FONT_SITE_INTENSITY_KEY, null);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        const clean = {};
        Object.entries(raw).forEach(([k, v]) => {
            const norm = normalizeHostInput(k);
            if (norm && (v === 'soft' || v === 'strong')) clean[norm] = v;
        });
        return clean;
    }

    // Правило поддомена не должно удалять настройку родительского домена.
    function siteRule(skipCurrent = false) {
        const modes = getSiteIntensityMap();
        const exclusions = new Set(getExcludedHosts());
        let domain = host;
        while (domain) {
            if (!skipCurrent || domain !== host) {
                if (exclusions.has(domain)) return { domain, mode: 'excluded' };
                if (Object.hasOwn(modes, domain)) return { domain, mode: modes[domain] };
            }
            const dot = domain.indexOf('.');
            if (dot < 0) break;
            domain = domain.slice(dot + 1);
        }
        return { domain: '', mode: fontIntensity };
    }

    const PROTECTED_FONT_SELECTOR = `:is(
        svg, math, mjx-container, .katex, [class*="mathjax" i], code, pre, kbd, samp, var, tt,
        .monaco-editor, .cm-editor, .ace_editor, .CodeMirror, .xterm, .terminal,
        [contenteditable], [role="textbox"], button, select, nav, [role="button"], [role="menu"],
        [role="img"], [aria-hidden="true"], [data-icon], [class*="icon" i], [class*="glyph" i],
        [class*="material-symbols" i], .fa, .fas, .fab, .far, .bi, .mdi, [class*="fa-" i]
    )`;

    let readingObserver;
    function watchReadingText(targets) {
        // Для явного font-family сайта повышаем приоритет только у текстовых
        // блоков. Одиночные глифы и лигатуры иконок не должны попасть под !important.
        const mark = el => {
            const prose = Array.prototype.some.call(el.childNodes, n => n.nodeType === 3 && /\p{L}{2,}[\s,.:;!?—-]+\p{L}/u.test(n.data));
            el.toggleAttribute('data-bt-prose', prose);
        };
        const scan = el => {
            if (el.matches(targets)) mark(el);
            if (el.childElementCount) el.querySelectorAll(targets).forEach(mark);
        };
        scan(document.documentElement);
        readingObserver = new MutationObserver(records => {
            const changed = new Set();
            for (const record of records) {
                const el = record.target.nodeType === 3 ? record.target.parentElement : record.target;
                if (el?.matches?.(targets)) changed.add(el);
                for (const child of record.addedNodes) if (child.nodeType === 1 && child.isConnected) scan(child);
            }
            changed.forEach(mark);
        });
        readingObserver.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    }

    function applyGlobalFont() {
        if (!document.documentElement) return;
        if (readingObserver) {
            readingObserver.disconnect();
            readingObserver = null;
            document.querySelectorAll('[data-bt-prose]').forEach(el => el.removeAttribute('data-bt-prose'));
        }
        const { mode } = siteRule();
        if (!fontEnabled || !host || mode === 'excluded') {
            removeManagedStyle('global-font');
            removeManagedStyle('font-face');
            return;
        }
        if (fontFamily !== DEFAULT_FONT) {
            removeManagedStyle('font-face');
        } else if (!managedStyles.has('font-face')) {
            setManagedStyle('font-face', `
                @font-face {
                    font-family: "Ubuntu Light Custom";
                    src: ${resolveFontSource()};
                    font-weight: 300;
                    unicode-range: U+0020-024F, U+0300-052F, U+1E00-1EFF, U+2000-206F, U+20A0-20CF, U+2116;
                    font-style: normal;
                    font-display: swap;
                }
            `);
        }
        const reading = 'p, blockquote, figcaption, [role="paragraph"], [itemprop="articleBody"], ytd-comment-view-model #content-text';
        const targets = mode === 'soft' ? reading : `${reading}, h1, h2, h3, h4, h5, h6, li, dt, dd, td, th, caption, summary, [role="heading"]`;
        const safe = `:where(:not(${PROTECTED_FONT_SELECTOR}, ${PROTECTED_FONT_SELECTOR} *))`;
        const prose = `${targets}, :is(article, [role="article"]) div, :is(p, blockquote, figcaption, [role="paragraph"]) span`;
        setManagedStyle('global-font', `
            @layer bt-reading {
                :where(${targets})${safe} {
                    font-family: ${fontStack()};
                }
            }
            [data-bt-prose]${safe} { font-family: ${fontStack()} !important; }
        `);
        watchReadingText(prose);
    }

    if (document.documentElement) applyGlobalFont();
    else document.addEventListener('DOMContentLoaded', applyGlobalFont, { once: true });

    // Во вложенных фреймах применяем только шрифт и слушаем его синхронизацию между вкладками,
    // не создавая дубликатов панелей, хоткеев и наблюдателей YouTube.
    if (!isTopWindow) {
        if (typeof GM_addValueChangeListener === 'function') {
            try {
                GM_addValueChangeListener(FONT_ENABLED_KEY, (_k, _oldV, newV) => {
                    fontEnabled = Boolean(newV);
                    applyGlobalFont();
                });
                GM_addValueChangeListener(FONT_EXCLUDED_KEY, () => applyGlobalFont());
                GM_addValueChangeListener(FONT_FAMILY_KEY, (_k, _oldV, value) => {
                    fontFamily = normalizeFontName(value) || DEFAULT_FONT;
                    applyGlobalFont();
                });
                GM_addValueChangeListener(FONT_SITE_INTENSITY_KEY, () => applyGlobalFont());
                GM_addValueChangeListener(FONT_INTENSITY_KEY, (_k, _oldV, newV) => {
                    if (newV === 'soft' || newV === 'strong') fontIntensity = newV;
                    applyGlobalFont();
                });
            } catch (_) {}
        }
        return;
    }

    // ==========================================
    // 2. ОБЩИЙ SHADOW DOM ХОСТ (OSD + ПАНЕЛЬ F2)
    // ==========================================

    let uiHost = null;
    let shadow = null;
    let osdEl = null;
    let osdTimer = null;
    let panelEl = null;
    let uiRefs = null;

    const SHADOW_CSS = `
        :host {
            --surface: #202123; --raised: #303135; --line: #3a3b3e;
            --ink: #f6f5f2; --muted: #b2b2b7; --accent: #ffb472; --danger: #ff9a8e;
            --ease: cubic-bezier(.18,.82,.22,1);
        }
        *, *::before, *::after { box-sizing: border-box; }
        [hidden] { display: none !important; }
        ::selection { color: var(--surface); background: var(--accent); }
        .bt-panel, .bt-osd {
            position: fixed; direction: ltr; text-align: left; color-scheme: dark;
            font: 400 14px/1.4 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
            color: var(--ink); background: var(--surface);
            font-variant-numeric: tabular-nums; max-width: calc(100vw - 16px);
            box-shadow: 0 18px 56px #0004, 0 4px 12px #0003;
        }
        .bt-osd {
            bottom: 26px; left: 50%; z-index: 2; pointer-events: none; width: max-content;
            font-size: 13px; padding: 10px 16px; border-radius: 10px; overflow-wrap: anywhere;
            opacity: 0; transform: translate(-50%, 8px);
            transition: opacity 140ms, transform 220ms var(--ease);
        }
        .bt-osd.visible { opacity: 1; transform: translate(-50%, 0); }
        .bt-osd[data-tone=on] { color: var(--accent); }
        .bt-panel {
            width: 374px; max-height: min(690px, 100vh - 16px); max-height: min(690px, 100dvh - 16px);
            display: flex; flex-direction: column; overflow: hidden; border-radius: 18px;
            visibility: hidden; opacity: 0; pointer-events: none; transform-origin: 80% 0;
            transform: translateY(-6px) scale(.976);
            transition: transform 150ms var(--ease), opacity 120ms, visibility 0s 150ms;
        }
        .bt-panel.open {
            visibility: visible; pointer-events: auto; opacity: 1; transform: none;
            transition: transform 260ms var(--ease), opacity 140ms;
        }
        button, input, select { margin: 0; border: 0; padding: 0; color: inherit; background: none; font: inherit; }
        button, select, input[type=checkbox], label { cursor: pointer; }
        :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        :disabled, label:has(:disabled) { cursor: default; }
        label:has(:disabled), button:disabled { opacity: .56; }
        svg { width: 18px; height: 18px; flex: none; }
        header, .row, .actions, .fold, .entry, .identity, .icon-btn, .action { display: flex; align-items: center; gap: 10px; }
        header { padding: 14px 14px 6px 20px; cursor: grab; touch-action: none; user-select: none; }
        header:active { cursor: grabbing; }
        header > svg { color: var(--accent); width: 23px; height: 23px; }
        header strong { flex: 1; font-size: 16px; font-weight: 600; letter-spacing: -.02em; }
        .icon-btn { justify-content: center; width: 32px; height: 32px; border-radius: 8px; color: var(--muted); }
        .icon-btn, .action, .fold, select, [role=tab] { transition: background 140ms, color 140ms, transform 140ms var(--ease); }
        .icon-btn:hover, .action:hover, select:enabled:hover { color: var(--ink); background: #414247; }
        .action:active, .icon-btn:active { transform: scale(.96); }
        kbd { font: inherit; font-size: 12px; color: var(--muted); border: 1px solid #505156; padding: 1px 6px 2px; border-radius: 5px; }
        [role=tablist] { display: flex; position: relative; margin: 0 20px; border-bottom: 1px solid var(--line); }
        [role=tab] { flex: 1; height: 41px; color: var(--muted); font-size: 13px; font-weight: 500; }
        [role=tab]:hover, [role=tab][aria-selected=true], .fold:hover { color: var(--ink); }
        [role=tab][aria-selected=true] { color: var(--accent); }
        [role=tab]:focus-visible { outline: none; }
        [role=tablist]::after {
            content: ''; position: absolute; bottom: -1px; left: 0; height: 2px; border-radius: 2px;
            background: var(--accent); width: calc(100% / var(--count)); transform: translateX(var(--offset));
            transition: transform 270ms var(--ease);
        }
        .body { overflow: hidden auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #606066 transparent; }
        [role=tabpanel] { padding: 4px 20px 16px; overflow-wrap: anywhere; }
        [role=tabpanel].enter { animation: reveal 235ms var(--ease); }
        @keyframes reveal { from { opacity: .4; transform: translateX(var(--direction)); } }
        .section { padding: 12px 0; }
        .section + .section { border-top: 1px solid var(--line); }
        .section:last-child { padding-bottom: 0; }
        .row, .fold { justify-content: space-between; min-height: 42px; padding: 6px 0; }
        .row > span:first-child, .identity { min-width: 0; }
        .row:has(input:enabled):hover, .fold:hover { color: var(--accent); }
        .row { transition: color 140ms; }
        .identity { flex: 1; gap: 14px; }
        .identity strong { font-weight: 600; font-size: 16px; letter-spacing: -.015em; }
        .sample { font: 400 40px/1.15 system-ui; letter-spacing: -.04em; color: var(--accent); max-width: 80px; overflow: hidden; }
        .preview { font-size: 14px; margin-top: 2px; }
        .font-form { margin-bottom: 12px; }
        .font-form .action { flex: none; }
        .font-error { color: var(--danger); font-size: 12.5px; margin: 3px 0; }
        .action.font-trigger {
            display: flex; align-items: center; justify-content: space-between; gap: 10px;
            width: 174px; max-width: 60%; font-weight: 400; flex: none; text-align: left;
        }
        .font-trigger[aria-expanded=true] { box-shadow: inset 0 0 0 1px var(--accent); }
        .font-trigger svg { color: var(--muted); transition: transform 200ms var(--ease); }
        .font-trigger[aria-expanded=true] svg { transform: rotate(180deg); }
        .font-menu {
            position: absolute; z-index: 1; width: min(234px, 100% - 24px); margin: 0; padding: 5px;
            background: #28292d; border-radius: 12px; overflow-y: auto; overscroll-behavior: contain;
            scrollbar-width: thin; scrollbar-color: #ffffff47 transparent;
            box-shadow: inset 0 0 0 1px #ffffff1f, 0 8px 26px #0005;
            transform-origin: top right; animation: show-fonts 180ms var(--ease);
        }
        .font-menu.above { transform-origin: bottom right; }
        @keyframes show-fonts { from { opacity: .25; transform: scale(.97); } }
        .font-menu [role=option] {
            display: flex; align-items: center; padding: 6px 9px; min-height: 34px; gap: 9px;
            cursor: pointer; border-radius: 7px; font-size: 13px; transition: background-color 110ms;
        }
        .font-menu [role=option].highlight { background: #ffffff17; }
        .font-menu [aria-selected=true] { color: var(--accent); }
        .font-menu [aria-selected=false] svg { visibility: hidden; }
        .font-menu svg { margin-left: auto; }
        .font-menu .letters { text-align: center; width: 32px; font-size: 16px; }
        .font-menu [role=option]:first-child { margin-bottom: 4px; color: var(--accent); }
        @supports (backdrop-filter: blur(1px)) {
            .font-menu { background: rgb(33 34 39 / 96%); backdrop-filter: blur(20px) saturate(135%); }
        }
        small, .note, .count { display: block; color: var(--muted); font-size: 12.5px; line-height: 1.45; }
        .note { margin: 8px 0 2px; }
        .scope { position: relative; display: flex; margin: 13px 0 0; padding: 3px; background: #161719; border-radius: 10px; }
        .scope::before {
            content: ''; position: absolute; inset: 3px 50% 3px 3px; background: #3b3c40; border-radius: 7px;
            box-shadow: 0 2px 5px #0003; transition: transform 250ms var(--ease);
        }
        .scope:has(input[value=strong]:checked)::before { transform: translateX(100%); }
        .scope label { position: relative; text-align: center; flex: 1; font-size: 13px; font-weight: 500; padding: 7px 0; color: var(--muted); }
        .scope label:has(:checked), .scope label:hover { color: var(--ink); }
        .scope label:has(:focus-visible) { outline: 2px solid var(--accent); border-radius: 7px; }
        .scope input { position: absolute; opacity: 0; inset: 0; width: 100%; height: 100%; cursor: inherit; }
        input[type=checkbox] {
            appearance: none; flex: none; width: 36px; height: 21px; padding: 3px; border-radius: 20px;
            background: #696b70; transition: background 160ms;
        }
        input[type=checkbox]::before {
            content: ''; display: block; width: 15px; height: 15px; border-radius: 50%; background: white;
            transition: transform 240ms var(--ease), background 140ms;
        }
        input[type=checkbox]:checked { background: var(--accent); }
        input[type=checkbox]:checked::before { transform: translateX(15px); background: #282222; }
        select, .action, input[type=text] { background: var(--raised); padding: 7px 10px; border-radius: 8px; font-size: 13px; min-height: 34px; }
        select { max-width: 56%; }
        option { background: var(--raised); color: var(--ink); }
        .domain { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; max-width: 100%; }
        .fold { width: 100%; text-align: left; }
        .count { margin-left: auto; }
        .fold svg { color: var(--muted); transition: transform 240ms var(--ease); }
        .fold[aria-expanded=true] svg { transform: rotate(180deg); }
        .drawer { display: grid; grid-template-rows: 0fr; visibility: hidden; transition: grid-template-rows 240ms var(--ease), visibility 0s 240ms; }
        .drawer.open { grid-template-rows: 1fr; visibility: visible; transition-delay: 0s; }
        .drawer > div { overflow: hidden; min-height: 0; }
        .drawer .row, .entry { font-size: 13px; min-height: 36px; padding: 4px; }
        .drawer .row { padding-left: 14px; }
        .drawer kbd { flex-shrink: 0; }
        .entry > span { flex: 1; min-width: 0; }
        .actions { padding: 6px 3px; }
        .action { justify-content: center; flex: 1; gap: 7px; font-weight: 500; }
        .action svg { width: 16px; height: 16px; }
        .danger { color: var(--danger); background: transparent; font-size: 13px; padding: 8px 4px; }
        .danger:hover { color: var(--ink); }
        input[type=text] { flex: 2; min-width: 0; caret-color: var(--accent); }
        input::placeholder { color: var(--muted); }
        .hint { color: var(--muted); display: flex; align-items: center; gap: 8px; font-size: 12px; margin-top: 9px; }
        .hint svg { width: 16px; height: 16px; }
        @supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)) {
            .bt-panel, .bt-osd {
                --raised: rgb(255 255 255 / 9%);
                --line: rgb(255 255 255 / 14%);
                --ink: #fff; --muted: #d2d3d8; --accent: #ffc18a; --danger: #ffb2aa;
                background: linear-gradient(145deg, #ffffff0d, transparent 48%), rgb(19 20 24 / 72%);
                -webkit-backdrop-filter: blur(26px) saturate(145%) brightness(.84);
                backdrop-filter: blur(26px) saturate(145%) brightness(.84);
                box-shadow: inset 0 1px #ffffff29, inset 0 0 0 1px #ffffff17,
                            0 20px 56px #0003, 0 4px 14px #0002;
            }
            .bt-osd { background: rgb(19 20 24 / 81%); }
            .scope { background: #08090c52; }
            .scope::before { background: #ffffff28; box-shadow: inset 0 1px #ffffff1a, 0 2px 6px #0002; }
            kbd { border-color: #ffffff38; }
            .icon-btn:hover, .action:hover, select:enabled:hover { background: #ffffff26; }
            option { background: #27282d; }
            input[type=checkbox]:not(:checked) { background: #ffffff42; }
            .body { scrollbar-color: #ffffff50 transparent; }
        }
        @media (prefers-reduced-transparency: reduce) {
            .bt-panel, .bt-osd { background: var(--surface); -webkit-backdrop-filter: none; backdrop-filter: none; }
            .font-menu { background: #28292d; backdrop-filter: none; }
        }
        @media (max-width: 350px) {
            [role=tabpanel] { padding-inline: 13px; }
            [role=tablist] { margin: 0 13px; }
            header { padding-left: 13px; gap: 7px; }
            header kbd { display: none; }
            .identity { gap: 8px; }
            .sample { font-size: 34px; }
            .scope label { font-size: 12px; }
        }
        @media (max-height: 500px) {
            .section { padding-block: 7px; }
            .row, .fold { min-height: 36px; padding-block: 4px; }
            .scope { margin-top: 7px; }
            .note, .hint { margin-top: 5px; }
        }
        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after { transition: none !important; animation: none !important; }
        }
        @media (forced-colors: active) {
            .font-menu [role=option].highlight { outline: 1px solid Highlight; }
            .bt-panel, .bt-osd { background: Canvas; color: CanvasText; backdrop-filter: none; }
            input[type=checkbox] { appearance: auto; }
            input[type=checkbox]::before { display: none; }
            [role=tab][aria-selected=true], .scope label:has(:checked) { text-decoration: underline; }
        }
    `;

    function ensureShadowHost() {
        if (shadow && uiHost && uiHost.isConnected) return shadow;
        const mountTarget = document.body || document.documentElement;
        if (!mountTarget) return null;

        if (!uiHost) {
            uiHost = document.createElement('div');
            uiHost.id = 'browser-tweaks-root';
            uiHost.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483646;pointer-events:none;';
            shadow = uiHost.attachShadow({ mode: 'open' });
            const style = document.createElement('style');
            style.textContent = SHADOW_CSS;
            shadow.appendChild(style);
        }
        if (!uiHost.isConnected) mountTarget.appendChild(uiHost);
        return shadow;
    }

    function showOSD(message, tone) {
        const root = ensureShadowHost();
        if (!root) return;
        if (!osdEl) {
            osdEl = document.createElement('div');
            osdEl.className = 'bt-osd';
            osdEl.setAttribute('role', 'status');
            root.appendChild(osdEl);
        }
        osdEl.textContent = message;
        if (tone) osdEl.dataset.tone = tone;
        else delete osdEl.dataset.tone;
        osdEl.classList.add('visible');
        clearTimeout(osdTimer);
        osdTimer = setTimeout(() => {
            if (osdEl) osdEl.classList.remove('visible');
        }, 1600);
    }

    const PANEL_HOTKEYS = {
        F2: {
            label: 'F2',
            match: e => e.key === 'F2' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
        },
        AltShiftB: {
            label: 'Alt + Shift + B',
            match: e => e.altKey && e.shiftKey && e.code === 'KeyB' && !e.ctrlKey && !e.metaKey
        },
        AltShiftM: {
            label: 'Alt + Shift + M',
            match: e => e.altKey && e.shiftKey && e.code === 'KeyM' && !e.ctrlKey && !e.metaKey
        },
        CtrlShiftF2: {
            label: 'Ctrl + Shift + F2',
            match: e => e.key === 'F2' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey
        }
    };

    let panelHotkey = 'F2';
    {
        const savedHotkey = gmGet(PANEL_HOTKEY_KEY, 'F2');
        if (Object.hasOwn(PANEL_HOTKEYS, savedHotkey)) panelHotkey = savedHotkey;
    }

    function getPanelHotkeyLabel() {
        return (PANEL_HOTKEYS[panelHotkey] || PANEL_HOTKEYS.F2).label;
    }

    function setSiteMode(mode) {
        if (!host) return;
        const modes = getSiteIntensityMap();
        const exclusions = getExcludedHosts().filter(domain => domain !== host);
        if (mode === 'excluded') exclusions.push(host);
        else if (mode === 'default') delete modes[host];
        else modes[host] = mode;
        gmSet(FONT_SITE_INTENSITY_KEY, modes);
        gmSet(FONT_EXCLUDED_KEY, exclusions);
        applyGlobalFont();
        syncFontUI();
    }

    function syncFontUI() {
        if (!uiRefs) return;
        const { domain, mode } = siteRule();
        const active = fontEnabled && host && mode !== 'excluded';
        uiRefs.font.checked = fontEnabled;
        const custom = !FONT_CHOICES.includes(fontFamily);
        uiRefs.family.disabled = !fontEnabled;
        uiRefs.familyLabel.textContent = fontFamily === 'system-ui' ? 'Системный' : fontFamily;
        uiRefs.family.title = uiRefs.familyLabel.textContent;
        uiRefs.family.setAttribute('aria-label', 'Гарнитура: ' + uiRefs.familyLabel.textContent);
        uiRefs.closeFonts();
        uiRefs.fontForm.hidden = !fontEnabled || !custom;
        uiRefs.localName.value = custom ? fontFamily : '';
        uiRefs.localName.setCustomValidity('');
        uiRefs.fontError.textContent = active && !canRenderFamily(fontFamily)
            ? `Шрифт «${fontFamily}» недоступен. Сейчас используется системный.` : '';
        uiRefs.sample.style.fontFamily = uiRefs.preview.style.fontFamily = active ? fontStack() : '';
        uiRefs.preview.textContent = !fontEnabled ? 'Выключен на всех сайтах' : active ? 'Пример текста · 123' : 'Здесь шрифт сайта';
        for (const input of uiRefs.scope.querySelectorAll('input')) {
            input.checked = input.value === fontIntensity;
            input.disabled = !fontEnabled;
        }
        uiRefs.scopeNote.textContent = fontIntensity === 'soft'
            ? 'Абзацы, цитаты и подписи к иллюстрациям.'
            : 'Также заголовки, списки и таблицы.';
        uiRefs.site.disabled = !fontEnabled || !host;
        uiRefs.site.options[0].textContent = siteRule(true).domain ? 'Наследовать' : 'Как везде';
        uiRefs.site.value = domain && domain === host ? mode : 'default';
        uiRefs.inherited.textContent = domain && domain !== host
            ? `${mode === 'excluded' ? 'Шрифт сайта' : mode === 'soft' ? 'Для чтения' : 'Расширенный'} · ${domain}` : '';
        const hosts = getExcludedHosts();
        uiRefs.count.textContent = String(hosts.length);
        uiRefs.clear.hidden = !hosts.length;
        uiRefs.list.replaceChildren();
        if (!hosts.length) uiRefs.list.append(node('div', 'note', 'Исключений пока нет.'));
        for (const name of hosts) {
            const entry = node('div', 'entry');
            const text = node('span', '', name);
            if (domain === name && mode === 'excluded') text.append(node('small', '', 'Действует здесь'));
            const remove = iconButton('close', 'Удалить ' + name, () => {
                removeExcludedHost(name);
                uiRefs.exclInput.focus({ preventScroll: true });
            });
            entry.append(text, remove);
            uiRefs.list.append(entry);
        }
    }
    function addExcludedHost(rawInput, showFeedback = true) {
        const normalized = normalizeHostInput(rawInput);
        if (!normalized) {
            if (showFeedback) showOSD('Введите корректный домен (например, example.com)', 'off');
            return { ok: false, reason: 'invalid' };
        }
        const hosts = getExcludedHosts();
        if (hosts.includes(normalized)) {
            if (showFeedback) showOSD('Сайт уже в списке: ' + normalized, 'off');
            return { ok: false, reason: 'duplicate', host: normalized };
        }
        gmSet(FONT_EXCLUDED_KEY, [...hosts, normalized]);
        applyGlobalFont();
        syncFontUI();
        if (showFeedback) showOSD('Добавлено в исключения: ' + normalized, 'off');
        return { ok: true, host: normalized };
    }

    function removeExcludedHost(targetHost, showFeedback = true) {
        const normalized = normalizeHostInput(targetHost) || String(targetHost || '').trim().toLowerCase();
        const hosts = getExcludedHosts();
        const next = hosts.filter(h => h !== normalized);
        if (next.length === hosts.length) return false;
        gmSet(FONT_EXCLUDED_KEY, next);
        applyGlobalFont();
        syncFontUI();
        if (showFeedback) showOSD('Удалено из исключений: ' + normalized, 'on');
        return true;
    }

    function clearExcludedHosts(showFeedback = true) {
        const hosts = getExcludedHosts();
        if (!hosts.length) return false;
        gmSet(FONT_EXCLUDED_KEY, []);
        applyGlobalFont();
        syncFontUI();
        if (showFeedback) showOSD('Список исключений очищен', 'on');
        return true;
    }

    function setGlobalFontEnabled(nextEnabled, showFeedback = true) {
        fontEnabled = Boolean(nextEnabled);
        gmSet(FONT_ENABLED_KEY, fontEnabled);
        applyGlobalFont();
        syncFontUI();

        if (showFeedback) {
            showOSD(
                fontEnabled ? 'Замена шрифта включена' : 'Замена шрифта выключена',
                fontEnabled ? 'on' : 'off'
            );
        }
        return fontEnabled;
    }

    function toggleGlobalFontEnabled(showFeedback = true) {
        return setGlobalFontEnabled(!fontEnabled, showFeedback);
    }

    function toggleFontExclusion() {
        if (!fontEnabled) return showOSD('Сначала включите замену шрифта: Alt + Shift + F');
        if (!host) return;
        if (siteRule().mode !== 'excluded') return addExcludedHost(host);
        // При возврате сайта восстанавливаем его прежний режим. Если исключён
        // родитель, включаем шрифт локально, не затрагивая соседние поддомены.
        if (siteRule(true).mode === 'excluded') setSiteMode(getSiteIntensityMap()[host] || fontIntensity);
        else removeExcludedHost(host, false);
        showOSD(`Замена шрифта включена для ${host}`, 'on');
    }

    function clampPanelPosition() {
        if (!panelEl || !panelEl.classList.contains('open')) return;
        const width = panelEl.offsetWidth;
        const height = panelEl.offsetHeight;
        const maxLeft = Math.max(8, window.innerWidth - width - 8);
        const maxTop = Math.max(8, window.innerHeight - height - 8);
        const currentLeft = Number.parseFloat(panelEl.style.left);
        const currentTop = Number.parseFloat(panelEl.style.top);
        const clampedLeft = Math.min(maxLeft, Math.max(8, Number.isFinite(currentLeft) ? currentLeft : maxLeft - 14));
        const clampedTop = Math.min(maxTop, Math.max(8, Number.isFinite(currentTop) ? currentTop : 72));
        panelEl.style.left = Math.round(clampedLeft) + 'px';
        panelEl.style.top = Math.round(clampedTop) + 'px';
        panelEl.style.right = 'auto';
    }

    function makeDraggable(panel, handle) {
        let drag;
        handle.addEventListener('pointerdown', e => {
            if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
            e.preventDefault();
            handle.setPointerCapture(e.pointerId);
            drag = { id: e.pointerId, x: e.clientX - panel.offsetLeft, y: e.clientY - panel.offsetTop };
        });
        handle.addEventListener('pointermove', e => {
            if (drag?.id !== e.pointerId) return;
            panel.style.left = e.clientX - drag.x + 'px';
            panel.style.top = e.clientY - drag.y + 'px';
            clampPanelPosition();
        });
        handle.addEventListener('lostpointercapture', e => {
            if (drag?.id !== e.pointerId) return;
            drag = null;
            gmSet(PANEL_POS_KEY, { left: panel.offsetLeft, top: panel.offsetTop });
        });
    }

    // ==========================================
    // 3. СОСТОЯНИЕ ГЛОБАЛЬНЫХ ИНСТРУМЕНТОВ И YOUTUBE
    // ==========================================

    const pipSupported = Boolean(document.pictureInPictureEnabled) || 'webkitSetPresentationMode' in HTMLVideoElement.prototype;
    const DEFAULT_GLOBAL_SETTINGS = {
        globalVideoSpeed: false,
        globalPiPHotkey: false,
        cleanTrackingUrl: false
    };

    let globalSettings = Object.assign({}, DEFAULT_GLOBAL_SETTINGS);
    {
        const storedGlobal = gmGet(GLOBAL_SETTINGS_KEY, null);
        if (storedGlobal && typeof storedGlobal === 'object' && !Array.isArray(storedGlobal)) {
            Object.keys(DEFAULT_GLOBAL_SETTINGS).forEach(k => {
                if (typeof storedGlobal[k] === 'boolean') globalSettings[k] = storedGlobal[k];
            });
        }
    }

    const HIDE_SUBKEYS = [
        ['hidePlayerClutter', 'Элементы и оверлеи плеера'],
        ['hideActionButtons', 'Кнопки под видео (Поделиться, Клип…)'],
        ['hideSidebarExtras', 'Лишние разделы бокового меню'],
        ['hideHeaderExtras', 'Голосовой поиск и код страны'],
        ['hidePromosAndShorts', 'Промо Premium, опросы и полки Shorts']
    ];

    const DEFAULT_YT_SETTINGS = {
        smoothAnim: false,
        hideElements: false,
        hidePlayerClutter: true,
        hideActionButtons: true,
        hideSidebarExtras: true,
        hideHeaderExtras: true,
        hidePromosAndShorts: true,
        wheelSpeed: false,
        translateComments: false,
        compactMode: false,
        autoQuality: false,
        speedHotkeys: false,
        videoScreenshot: false,
        autoTheater: false,
        focusMode: false,
        rememberChannelSpeed: false
    };

    const QUALITY_MAP = {
        hd720: 'HD (720p)',
        hd1080: 'FHD (1080p)',
        hd1440: '2K (1440p)',
        hd2160: '4K (2160p)'
    };

    let ytSettings = Object.assign({}, DEFAULT_YT_SETTINGS);
    let selectedQuality = 'hd1080';
    let speedStep = 0.25;
    {
        const initialStep = Number(gmGet(YT_SPEED_STEP_KEY, 0.25));
        if ([0.05, 0.1, 0.25, 0.5].includes(initialStep)) speedStep = initialStep;
    }

    function migrateLegacyYouTubeStorage() {
        if (!isYouTube || gmGet(MIGRATION_KEY, false)) return;
        try {
            const rawSettings = localStorage.getItem(LEGACY_KEYS.settings);
            if (rawSettings && gmGet(YT_SETTINGS_KEY, null) === null) {
                gmSet(YT_SETTINGS_KEY, Object.assign({}, DEFAULT_YT_SETTINGS, JSON.parse(rawSettings)));
            }
            const rawQuality = localStorage.getItem(LEGACY_KEYS.quality);
            if (rawQuality && Object.hasOwn(QUALITY_MAP, rawQuality) && gmGet(YT_QUALITY_KEY, null) === null) {
                gmSet(YT_QUALITY_KEY, rawQuality);
            }
            const rawStep = Number(localStorage.getItem(LEGACY_KEYS.speedStep));
            if ([0.05, 0.1, 0.25, 0.5].includes(rawStep) && gmGet(YT_SPEED_STEP_KEY, null) === null) {
                gmSet(YT_SPEED_STEP_KEY, rawStep);
            }
            const rawPos = localStorage.getItem(LEGACY_KEYS.pos);
            if (rawPos && gmGet(PANEL_POS_KEY, null) === null) {
                const parsedPos = JSON.parse(rawPos);
                const left = Number.parseFloat(parsedPos && parsedPos.left);
                const top = Number.parseFloat(parsedPos && parsedPos.top);
                if (Number.isFinite(left) && Number.isFinite(top)) gmSet(PANEL_POS_KEY, { left, top });
            }
            const rawCache = localStorage.getItem(LEGACY_KEYS.cache);
            if (rawCache && gmGet(TRANSLATION_CACHE_KEY, null) === null) {
                const parsedCache = JSON.parse(rawCache);
                if (parsedCache && typeof parsedCache === 'object') gmSet(TRANSLATION_CACHE_KEY, parsedCache);
            }
            gmSet(MIGRATION_KEY, true);
        } catch (_) {}
    }

    if (isYouTube) {
        migrateLegacyYouTubeStorage();
        const storedSettings = gmGet(YT_SETTINGS_KEY, null);
        if (storedSettings && typeof storedSettings === 'object') {
            ytSettings = Object.assign({}, DEFAULT_YT_SETTINGS, storedSettings);
        }
        const storedQuality = gmGet(YT_QUALITY_KEY, 'hd1080');
        if (Object.hasOwn(QUALITY_MAP, storedQuality)) selectedQuality = storedQuality;
        const storedStep = Number(gmGet(YT_SPEED_STEP_KEY, 0.25));
        if ([0.05, 0.1, 0.25, 0.5].includes(storedStep)) speedStep = storedStep;
    }

    // ==========================================
    // 4. ФУНКЦИОНАЛЬНЫЕ МОДУЛИ YOUTUBE
    // ==========================================

    function applySmoothAnimations() {
        setManagedStyle('yt-smooth', `
            @media (prefers-reduced-motion: no-preference) {
              #columns, #primary, #secondary, ytd-comments, ytd-rich-item-renderer, ytd-compact-video-renderer {
                transition: opacity 0.22s ease, background-color 0.22s ease !important;
              }
            }
        `);
    }

    function buildHideElementsCSS() {
        if (!ytSettings.hideElements) return '';
        const rules = [];

        if (ytSettings.hideHeaderExtras) {
            rules.push(`
                #voice-search-button,
                #country-code,
                .sbfl_a, .YtSearchboxComponentReportButton, .ytSearchboxComponentReportButton,
                .gsst_a, .YtSearchboxComponentYtdTextInputAssistantWrapper, .ytSearchboxComponentYtdTextInputAssistantWrapper {
                    display: none !important;
                }
            `);
        }

        if (ytSettings.hidePlayerClutter) {
            rules.push(`
                a.ytp-next-button.ytp-button,
                a.ytp-prev-button.ytp-button,
                .ytp-jump-button,
                .ytp-button.ytp-remote-button,
                .ytp-button.ytp-miniplayer-button,
                .ytp-button:has(.ytp-autonav-toggle-button[aria-checked="false"]),
                button[title="Автовоспроизведение выключено"],
                button[title="Автоматичне відтворення вимкнено"],
                button[title="Autoplay is off"],
                button[title="Субтитры недоступны"],
                button[title="Субтитри недоступні"],
                button[title="Subtitles/closed captions unavailable"],
                .ytp-paid-content-overlay,
                ytm-paid-content-overlay-renderer,
                .iv-branding,
                .annotation.annotation-type-custom.iv-branding,
                #movie_player > [class^="ytp-ce-"],
                .ytp-cards-teaser,
                .ytp-cards-button,
                .ytp-cards-teaser-text,
                .ytp-fullerscreen-edu-button-subtle,
                .ytp-pause-overlay-container,
                #reaction-control-panel {
                    display: none !important;
                }
            `);
        }

        if (ytSettings.hideActionButtons) {
            rules.push(`
                ytd-download-button-renderer,
                #sponsor-button,
                [role="button"][aria-label="Добавить в очередь"],
                [role="button"][aria-label="Додати в чергу"],
                [role="button"][aria-label="Add to queue"],
                yt-button-view-model:has(button[aria-label="Поделиться"]),
                yt-button-view-model:has(button[aria-label="Создать клип"]),
                yt-button-view-model:has(button[aria-label="Спасибо"]),
                yt-button-view-model:has(button[aria-label="Показать текст видео"]),
                yt-button-view-model:has(button[aria-label="Share"]),
                yt-button-view-model:has(button[aria-label="Clip"]),
                yt-button-view-model:has(button[aria-label="Thanks"]),
                yt-button-view-model:has(button[aria-label="Thank You"]),
                yt-button-view-model:has(button[aria-label="Show transcript"]),
                yt-button-view-model:has(button[aria-label="Show text version"]),
                yt-button-view-model:has(button[aria-label="Поділитися"]),
                yt-button-view-model:has(button[aria-label="Створити кліп"]),
                yt-button-view-model:has(button[aria-label="Дякую"]),
                yt-button-view-model:has(button[aria-label="Показати текстову версію"]) {
                    display: none !important;
                }
            `);
        }

        if (ytSettings.hideSidebarExtras) {
            rules.push(`
                #footer.ytd-guide-renderer,
                ytd-guide-entry-renderer:has(> a[href^="/gaming"]),
                ytd-guide-entry-renderer:has(> a[href^="/channel/UCEgdi0XIXXZ-qJOFPf4JSKw"]),
                ytd-guide-entry-renderer:has(> a[href^="/feed/courses"]),
                ytd-guide-entry-renderer:has(> a[href^="/podcasts"]),
                ytd-guide-entry-renderer:has(> a[href^="/playables"]),
                ytd-guide-entry-renderer:has(> a[href*="youtube.com/premium"]),
                ytd-guide-entry-renderer:has(> a[href*="music.youtube.com"]),
                ytd-guide-entry-renderer:has(> a[href*="youtubekids.com"]),
                ytd-guide-section-renderer:nth-child(3) > #items > ytd-guide-entry-renderer:nth-child(n+2),
                ytd-guide-section-renderer:nth-child(4) {
                    display: none !important;
                }
            `);
        }

        if (ytSettings.hidePromosAndShorts) {
            rules.push(`
                ytd-search-pyv-renderer,
                [class^="ytd-promoted-"],
                ytd-video-renderer + ytd-shelf-renderer,
                ytd-video-renderer + ytd-reel-shelf-renderer,
                ytd-reel-shelf-renderer,
                ytd-rich-section-renderer:has(a[href^="/premium"]),
                #premium-upsell-link,
                #clarify-box,
                .ytd-watch-flexy.attached-message,
                ytd-popup-container tp-yt-paper-dialog ytd-single-option-survey-renderer,
                #donation-shelf,
                .sparkles-light-cta,
                ytd-feed-nudge-renderer,
                #teaser-carousel:has(> .ytVideoMetadataCarouselViewModelHost),
                #newness-dot {
                    display: none !important;
                }
            `);
        }

        return rules.join('\n');
    }

    function applyHideElementsCSS() {
        const css = buildHideElementsCSS();
        if (css) setManagedStyle('yt-hide', css);
        else removeManagedStyle('yt-hide');
    }

    function applyCompactMode() {
        setManagedStyle('yt-compact', `
            ytd-rich-grid-renderer { --ytd-rich-grid-item-margin: 8px !important; --ytd-rich-grid-gutter-margin: 8px !important; }
            ytd-rich-item-renderer { margin-bottom: 8px !important; }
            ytd-video-renderer, ytd-compact-video-renderer { margin-bottom: 6px !important; padding: 4px 0 !important; }
            #masthead-container { --ytd-masthead-height: 48px !important; }
            #container.ytd-masthead { height: 48px !important; }
            ytd-comment-thread-renderer { margin-bottom: 12px !important; }
            #secondary { padding-left: 8px !important; }
        `);
    }

    // --- 4.1. Авто-качество с мостом через границу песочницы ---

    const QUALITY_ORDER = ['highres', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
    let qualityBridgeInjected = false;
    let autoQualityActive = false;
    let qualityTimers = [];

    function pickTargetQuality(available, preferred) {
        if (!available || !available.length) return null;
        if (available.includes(preferred)) return preferred;
        const idx = QUALITY_ORDER.indexOf(preferred);
        const lower = QUALITY_ORDER.slice(Math.max(0, idx + 1)).find(q => available.includes(q));
        return lower || QUALITY_ORDER.find(q => available.includes(q)) || available[0];
    }

    function ensurePageQualityBridge() {
        if (qualityBridgeInjected) return;
        qualityBridgeInjected = true;
        try {
            const script = document.createElement('script');
            script.textContent = `(function(){
                const order = ['highres','hd2160','hd1440','hd1080','hd720','large','medium','small','tiny'];
                document.addEventListener('bt:set-yt-quality', function(ev) {
                    const preferred = ev && ev.detail;
                    const p = document.getElementById('movie_player');
                    if (!preferred || !p || typeof p.getAvailableQualityLevels !== 'function') return;
                    const avail = p.getAvailableQualityLevels() || [];
                    if (!avail.length) return;
                    let target = avail.includes(preferred) ? preferred : null;
                    if (!target) {
                        const idx = order.indexOf(preferred);
                        target = order.slice(Math.max(0, idx + 1)).find(q => avail.includes(q)) || order.find(q => avail.includes(q)) || avail[0];
                    }
                    if (!target || (typeof p.getPlaybackQuality === 'function' && p.getPlaybackQuality() === target)) return;
                    if (typeof p.setPlaybackQualityRange === 'function') p.setPlaybackQualityRange(target, target);
                    if (typeof p.setPlaybackQuality === 'function') p.setPlaybackQuality(target);
                });
            })();`;
            (document.head || document.documentElement).appendChild(script);
            script.remove();
        } catch (_) {}
    }

    function setPreferredQuality() {
        const domPlayer = document.getElementById('movie_player');
        if (!domPlayer) return;

        // 1. Прямой доступ через Xray (Firefox wrappedJSObject) или unsafeWindow
        let rawPlayer = null;
        try {
            rawPlayer = domPlayer.wrappedJSObject
                || (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.document && unsafeWindow.document.getElementById('movie_player'))
                || domPlayer;
        } catch (_) {
            rawPlayer = domPlayer;
        }

        try {
            if (rawPlayer && typeof rawPlayer.getAvailableQualityLevels === 'function') {
                const rawLevels = rawPlayer.getAvailableQualityLevels();
                const available = Array.isArray(rawLevels) ? rawLevels : Array.from(rawLevels || []);
                if (!available.length) return;
                const target = pickTargetQuality(available, selectedQuality);
                const current = typeof rawPlayer.getPlaybackQuality === 'function' ? rawPlayer.getPlaybackQuality() : '';
                if (!target || current === target) return;
                if (typeof rawPlayer.setPlaybackQualityRange === 'function') rawPlayer.setPlaybackQualityRange(target, target);
                if (typeof rawPlayer.setPlaybackQuality === 'function') rawPlayer.setPlaybackQuality(target);
                return;
            }
        } catch (_) {}

        // 2. Резервный мост в page-контекст для изолированных песочниц Chromium
        ensurePageQualityBridge();
        document.dispatchEvent(new CustomEvent('bt:set-yt-quality', { detail: selectedQuality }));
    }

    function scheduleQualityPass() {
        if (!autoQualityActive) return;
        qualityTimers.forEach(t => clearTimeout(t));
        qualityTimers = [
            setTimeout(setPreferredQuality, 80),
            setTimeout(setPreferredQuality, 650),
            setTimeout(setPreferredQuality, 1800)
        ];
    }

    function onVideoQualityEvent(e) {
        if (!autoQualityActive) return;
        if (e.target && e.target.tagName === 'VIDEO') scheduleQualityPass();
    }

    function applyAutoQuality() {
        if (autoQualityActive) return;
        autoQualityActive = true;
        window.addEventListener('yt-navigate-finish', scheduleQualityPass);
        window.addEventListener('yt-page-data-updated', scheduleQualityPass);
        window.addEventListener('loadedmetadata', onVideoQualityEvent, true);
        window.addEventListener('playing', onVideoQualityEvent, true);
        scheduleQualityPass();
    }

    function removeAutoQuality() {
        autoQualityActive = false;
        qualityTimers.forEach(t => clearTimeout(t));
        qualityTimers = [];
        window.removeEventListener('yt-navigate-finish', scheduleQualityPass);
        window.removeEventListener('yt-page-data-updated', scheduleQualityPass);
        window.removeEventListener('loadedmetadata', onVideoQualityEvent, true);
        window.removeEventListener('playing', onVideoQualityEvent, true);
    }

    // --- 4.2. Скорость воспроизведения (YouTube и универсальный HTML5), память по каналам и PiP ---

    let speedHotkeyHandler = null;
    let wheelSpeedHandler = null;
    let pipHotkeyHandler = null;
    let channelSpeedTimers = [];
    let lastAppliedChannelSpeedToken = '';
    let channelSpeedActive = false;

    function getChannelSpeedsMap() {
        const raw = gmGet(YT_CHANNEL_SPEEDS_KEY, null);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        const clean = {};
        Object.entries(raw).forEach(([k, v]) => {
            const num = Number(v);
            if (typeof k === 'string' && k && Number.isFinite(num) && num >= 0.25 && num <= 4) {
                clean[k] = Math.round(num * 100) / 100;
            }
        });
        return clean;
    }

    function saveChannelSpeedsMap(map) {
        const entries = Object.entries(map).slice(-200);
        gmSet(YT_CHANNEL_SPEEDS_KEY, Object.fromEntries(entries));
    }

    function getCurrentYouTubeChannelKey() {
        if (!isYouTube) return '';
        const link = document.querySelector(
            'ytd-watch-metadata ytd-video-owner-renderer a.yt-simple-endpoint[href], #owner ytd-video-owner-renderer a.yt-simple-endpoint[href], #upload-info #channel-name a[href]'
        );
        if (!link) return '';
        try {
            const parsed = new URL(link.getAttribute('href') || link.href, location.origin);
            const path = decodeURIComponent(parsed.pathname || '').trim().toLowerCase().replace(/\/+$/, '');
            if (path.startsWith('/@') || path.startsWith('/channel/') || path.startsWith('/c/') || path.startsWith('/user/')) {
                return path;
            }
        } catch (_) {}
        return '';
    }

    function getActiveWatchVideo() {
        const path = location.pathname || '';
        const isWatchRoute = /^\/(watch|shorts|live)\b/.test(path);
        const candidates = Array.from(document.querySelectorAll('video')).filter(v => {
            if (v.closest('ytd-moving-thumbnail-renderer, #inline-preview-player')) return false;
            return v.readyState > 0 && v.offsetWidth > 120 && v.offsetHeight > 80;
        });
        if (isWatchRoute) return candidates[0] || document.querySelector('#movie_player video, ytd-shorts video');
        return candidates.find(v => !v.paused) || null;
    }

    function getActiveGenericVideo() {
        if (isYouTube) return getActiveWatchVideo();
        const videos = Array.from(document.querySelectorAll('video')).filter(v => {
            const rect = v.getBoundingClientRect();
            return rect.width >= 120 && rect.height >= 80;
        });
        if (!videos.length) return null;
        const playing = videos.find(v => !v.paused && !v.ended);
        if (playing) return playing;
        const ready = videos.find(v => v.readyState > 0);
        if (ready) return ready;
        videos.sort((a, b) => (b.offsetWidth * b.offsetHeight) - (a.offsetWidth * a.offsetHeight));
        return videos[0];
    }

    function findVideoAtPoint(clientX, clientY, eventTarget) {
        if (isYouTube) {
            const player = document.querySelector('#movie_player, .html5-video-player');
            if (player && player.contains(eventTarget)) {
                return player.querySelector('video') || document.querySelector('video');
            }
            if (!globalSettings.globalVideoSpeed) return null;
        }
        const videos = Array.from(document.querySelectorAll('video'));
        for (let i = 0; i < videos.length; i++) {
            const v = videos[i];
            if (isYouTube && v.closest('ytd-moving-thumbnail-renderer, #inline-preview-player')) continue;
            const rect = v.getBoundingClientRect();
            if (rect.width < 120 || rect.height < 80) continue;
            if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
                return v;
            }
        }
        return null;
    }

    function isEditableEventTarget(e) {
        const composed = typeof e.composedPath === 'function' ? e.composedPath() : null;
        const target = (composed && composed[0]) || e.target;
        return Boolean(target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)));
    }

    function applyPlaybackRate(video, rate, fromUser = true) {
        const clamped = Math.round(Math.max(0.25, Math.min(4, rate)) * 100) / 100;
        video.playbackRate = clamped;

        if (fromUser && isYouTube && ytSettings.rememberChannelSpeed) {
            const chKey = getCurrentYouTubeChannelKey();
            if (chKey) {
                const map = getChannelSpeedsMap();
                const hadSaved = Object.prototype.hasOwnProperty.call(map, chKey);
                if (Math.abs(clamped - 1) < 0.001) {
                    if (hadSaved) {
                        delete map[chKey];
                        saveChannelSpeedsMap(map);
                        showOSD('Скорость: 1.00× (сброшено для канала)');
                        return;
                    }
                } else {
                    map[chKey] = clamped;
                    saveChannelSpeedsMap(map);
                    showOSD('Скорость: ' + clamped.toFixed(2) + '× (канал запомнен)');
                    return;
                }
            }
        }
        showOSD('Скорость: ' + clamped.toFixed(2) + '×');
    }

    function restoreSavedChannelSpeed() {
        if (!channelSpeedActive || !isYouTube || !ytSettings.rememberChannelSpeed) return;
        if (!/^\/(watch|live)\b/.test(location.pathname || '')) return;
        const video = getActiveWatchVideo();
        const chKey = getCurrentYouTubeChannelKey();
        if (!video || !chKey) return;

        const vidParam = new URLSearchParams(location.search).get('v') || location.pathname;
        const token = vidParam + '|' + chKey;
        if (lastAppliedChannelSpeedToken === token) return;
        lastAppliedChannelSpeedToken = token;

        const map = getChannelSpeedsMap();
        const targetRate = Object.prototype.hasOwnProperty.call(map, chKey) ? map[chKey] : 1;
        if (Math.abs((video.playbackRate || 1) - targetRate) > 0.005) {
            video.playbackRate = targetRate;
            if (Math.abs(targetRate - 1) >= 0.005) {
                showOSD('Скорость канала: ' + targetRate.toFixed(2) + '×');
            }
        }
    }

    function scheduleChannelSpeedRestore() {
        if (!channelSpeedActive) return;
        channelSpeedTimers.forEach(t => clearTimeout(t));
        channelSpeedTimers = [
            setTimeout(restoreSavedChannelSpeed, 220),
            setTimeout(restoreSavedChannelSpeed, 850),
            setTimeout(restoreSavedChannelSpeed, 1800)
        ];
    }

    function onChannelSpeedNavigate() {
        lastAppliedChannelSpeedToken = '';
        scheduleChannelSpeedRestore();
    }

    function applyChannelSpeedMemory() {
        if (channelSpeedActive) return;
        channelSpeedActive = true;
        window.addEventListener('yt-navigate-finish', onChannelSpeedNavigate);
        window.addEventListener('yt-page-data-updated', scheduleChannelSpeedRestore);
        scheduleChannelSpeedRestore();
    }

    function removeChannelSpeedMemory() {
        channelSpeedActive = false;
        channelSpeedTimers.forEach(t => clearTimeout(t));
        channelSpeedTimers = [];
        window.removeEventListener('yt-navigate-finish', onChannelSpeedNavigate);
        window.removeEventListener('yt-page-data-updated', scheduleChannelSpeedRestore);
    }

    function applySpeedHotkeys() {
        if (speedHotkeyHandler) return;
        speedHotkeyHandler = function (e) {
            if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
            if (isEditableEventTarget(e)) return;
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== '0') return;

            const video = (isYouTube && ytSettings.speedHotkeys) ? getActiveWatchVideo() : getActiveGenericVideo();
            if (!video) return;

            e.preventDefault();
            const current = video.playbackRate || 1;
            if (e.key === 'ArrowUp') applyPlaybackRate(video, current + speedStep, true);
            else if (e.key === 'ArrowDown') applyPlaybackRate(video, current - speedStep, true);
            else applyPlaybackRate(video, 1, true);
        };
        window.addEventListener('keydown', speedHotkeyHandler, true);
    }

    function removeSpeedHotkeys() {
        if (!speedHotkeyHandler) return;
        window.removeEventListener('keydown', speedHotkeyHandler, true);
        speedHotkeyHandler = null;
    }

    // SmoothScroll разбивает один щелчок на серию событий с инерцией.
    // Считаем паузу от последнего события, а не от первого шага.
    function wheelSteps() {
        let previousTarget = null;
        let direction = 0;
        let lastEvent = -Infinity;
        return (target, deltaY) => {
            const next = Math.sign(deltaY);
            const now = performance.now();
            const tail = previousTarget === target && direction === next && now - lastEvent < 95;
            lastEvent = now;
            direction = next;
            previousTarget = target;
            return tail ? 0 : next;
        };
    }

    function applyWheelSpeed() {
        if (wheelSpeedHandler) return;
        const step = wheelSteps();
        wheelSpeedHandler = function (e) {
            if (!e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !e.deltaY) return;
            const composed = typeof e.composedPath === 'function' ? e.composedPath() : null;
            if (uiHost && composed && composed.includes(uiHost)) return;
            const video = findVideoAtPoint(e.clientX, e.clientY, e.target);
            if (!video) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            const ticks = step(video, e.deltaY);
            if (ticks) applyPlaybackRate(video, video.playbackRate - ticks * speedStep, true);
        };
        window.addEventListener('wheel', wheelSpeedHandler, { passive: false, capture: true });
    }

    function removeWheelSpeed() {
        if (!wheelSpeedHandler) return;
        window.removeEventListener('wheel', wheelSpeedHandler, { capture: true });
        wheelSpeedHandler = null;
    }

    function togglePictureInPicture() {
        if (document.pictureInPictureElement && typeof document.exitPictureInPicture === 'function') {
            document.exitPictureInPicture().then(
                () => showOSD('Картинка в картинке: выключена'),
                () => showOSD('Не удалось закрыть PiP', 'off')
            );
            return true;
        }
        const video = getActiveGenericVideo();
        if (!video) return false;
        if (typeof video.requestPictureInPicture === 'function') {
            try {
                video.disablePictureInPicture = false;
                video.removeAttribute('disablepictureinpicture');
            } catch (_) {}
            video.requestPictureInPicture().then(
                () => showOSD('Картинка в картинке: включена', 'on'),
                () => showOSD('Браузер заблокировал запуск PiP', 'off')
            );
            return true;
        }
        if (typeof video.webkitSetPresentationMode === 'function') {
            const nextMode = video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
            video.webkitSetPresentationMode(nextMode);
            showOSD('Картинка в картинке: переключена', 'on');
            return true;
        }
        showOSD('В Firefox для PiP используйте Ctrl + Shift + ]', 'off');
        return true;
    }

    function applyPiPHotkey() {
        if (pipHotkeyHandler) return;
        pipHotkeyHandler = function (e) {
            if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || e.repeat || e.code !== 'KeyP') return;
            if (isEditableEventTarget(e)) return;
            const video = document.pictureInPictureElement || getActiveGenericVideo();
            if (!video) return;
            e.preventDefault();
            togglePictureInPicture();
        };
        window.addEventListener('keydown', pipHotkeyHandler, true);
    }

    function removePiPHotkey() {
        if (!pipHotkeyHandler) return;
        window.removeEventListener('keydown', pipHotkeyHandler, true);
        pipHotkeyHandler = null;
    }

    // --- 4.2b. Скриншот чистого кадра YouTube, авто-широкий плеер и режим фокуса ---

    let screenshotHotkeyHandler = null;
    let screenshotBtnTimer = null;
    let screenshotNavBound = false;
    let autoTheaterActive = false;
    let autoTheaterTimers = [];
    let lastAutoTheaterVideoKey = '';

    function formatVideoTimeSlug(sec) {
        const total = Math.max(0, Math.floor(Number(sec) || 0));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = total % 60;
        const pad = n => String(n).padStart(2, '0');
        return h > 0 ? `${pad(h)}h${pad(m)}m${pad(s)}s` : `${pad(m)}m${pad(s)}s`;
    }

    function captureYouTubeVideoFrame() {
        const video = getActiveWatchVideo();
        if (!video || !video.videoWidth || !video.videoHeight) {
            showOSD('Видео ещё не готово для снимка кадра', 'off');
            return false;
        }
        try {
            const w = video.videoWidth;
            const h = video.videoHeight;
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(video, 0, 0, w, h);

            const vidId = (new URLSearchParams(location.search).get('v') || 'video').replace(/[^a-zA-Z0-9_-]/g, '');
            const filename = `youtube-frame-${vidId || 'video'}-${formatVideoTimeSlug(video.currentTime)}.png`;

            canvas.toBlob(blob => {
                if (!blob) {
                    showOSD('Не удалось сформировать PNG кадра', 'off');
                    return;
                }
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                link.style.display = 'none';
                (document.body || document.documentElement).appendChild(link);
                link.click();
                link.remove();
                setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1800);

                if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof ClipboardItem !== 'undefined') {
                    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
                        () => showOSD(`Кадр сохранён и скопирован (${w}×${h})`, 'on'),
                        () => showOSD(`Кадр сохранён в PNG (${w}×${h})`, 'on')
                    );
                } else {
                    showOSD(`Кадр сохранён в PNG (${w}×${h})`, 'on');
                }
            }, 'image/png');
            return true;
        } catch (_) {
            showOSD('Не удалось захватить кадр видео', 'off');
            return false;
        }
    }

    function ensureYouTubeScreenshotButton() {
        if (!isYouTube || !ytSettings.videoScreenshot) return;
        const rightControls = document.querySelector('#movie_player .ytp-right-controls');
        if (!rightControls || rightControls.querySelector('.bt-ytp-screenshot-btn')) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ytp-button bt-ytp-screenshot-btn';
        btn.title = 'Скриншот кадра (Alt + Shift + S)';
        btn.setAttribute('aria-label', 'Скриншот кадра');
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '22');
        svg.setAttribute('height', '22');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.9');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z');
        const circle = document.createElementNS(svgNS, 'circle');
        circle.setAttribute('cx', '12');
        circle.setAttribute('cy', '13');
        circle.setAttribute('r', '4');
        svg.append(path, circle);
        btn.appendChild(svg);

        btn.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();
            captureYouTubeVideoFrame();
        });
        rightControls.insertBefore(btn, rightControls.firstChild);
    }

    function scheduleScreenshotButtonMount() {
        if (!ytSettings.videoScreenshot) return;
        ensureYouTubeScreenshotButton();
        clearTimeout(screenshotBtnTimer);
        screenshotBtnTimer = setTimeout(ensureYouTubeScreenshotButton, 700);
    }

    function applyVideoScreenshotFeature() {
        setManagedStyle('yt-screenshot-btn', `
            .bt-ytp-screenshot-btn {
                display: inline-flex !important;
                align-items: center !important;
                justify-content: center !important;
                vertical-align: top !important;
                color: #fff !important;
                opacity: 0.9;
                transition: opacity 0.15s ease;
            }
            .bt-ytp-screenshot-btn:hover {
                opacity: 1;
            }
        `);
        if (!screenshotHotkeyHandler) {
            screenshotHotkeyHandler = function (e) {
                if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat || e.code !== 'KeyS') return;
                if (isEditableEventTarget(e)) return;
                const video = getActiveWatchVideo();
                if (!video) return;
                e.preventDefault();
                captureYouTubeVideoFrame();
            };
            window.addEventListener('keydown', screenshotHotkeyHandler, true);
        }
        if (!screenshotNavBound) {
            screenshotNavBound = true;
            window.addEventListener('yt-navigate-finish', scheduleScreenshotButtonMount);
            window.addEventListener('loadedmetadata', scheduleScreenshotButtonMount, true);
        }
        scheduleScreenshotButtonMount();
    }

    function removeVideoScreenshotFeature() {
        clearTimeout(screenshotBtnTimer);
        removeManagedStyle('yt-screenshot-btn');
        if (screenshotHotkeyHandler) {
            window.removeEventListener('keydown', screenshotHotkeyHandler, true);
            screenshotHotkeyHandler = null;
        }
        if (screenshotNavBound) {
            screenshotNavBound = false;
            window.removeEventListener('yt-navigate-finish', scheduleScreenshotButtonMount);
            window.removeEventListener('loadedmetadata', scheduleScreenshotButtonMount, true);
        }
        document.querySelectorAll('.bt-ytp-screenshot-btn').forEach(el => el.remove());
    }

    function tryEnableYouTubeTheater() {
        if (!autoTheaterActive || !isYouTube || !ytSettings.autoTheater) return;
        if (!/^\/watch\b/.test(location.pathname || '')) return;
        const vidKey = new URLSearchParams(location.search).get('v') || location.href;
        if (lastAutoTheaterVideoKey === vidKey) return;

        const flexy = document.querySelector('ytd-watch-flexy');
        if (!flexy) return;
        if (flexy.hasAttribute('theater') || flexy.hasAttribute('fullscreen') || document.fullscreenElement) {
            lastAutoTheaterVideoKey = vidKey;
            return;
        }
        const sizeBtn = document.querySelector('#movie_player .ytp-size-button');
        if (sizeBtn) {
            lastAutoTheaterVideoKey = vidKey;
            sizeBtn.click();
        }
    }

    function scheduleAutoTheater() {
        if (!autoTheaterActive) return;
        autoTheaterTimers.forEach(t => clearTimeout(t));
        autoTheaterTimers = [
            setTimeout(tryEnableYouTubeTheater, 180),
            setTimeout(tryEnableYouTubeTheater, 900)
        ];
    }

    function onAutoTheaterNavigate() {
        lastAutoTheaterVideoKey = '';
        scheduleAutoTheater();
    }

    function applyAutoTheater() {
        if (autoTheaterActive) return;
        autoTheaterActive = true;
        lastAutoTheaterVideoKey = '';
        window.addEventListener('yt-navigate-finish', onAutoTheaterNavigate);
        scheduleAutoTheater();
    }

    function removeAutoTheater() {
        autoTheaterActive = false;
        autoTheaterTimers.forEach(t => clearTimeout(t));
        autoTheaterTimers = [];
        window.removeEventListener('yt-navigate-finish', onAutoTheaterNavigate);
    }

    function applyFocusMode() {
        setManagedStyle('yt-focus', `
            ytd-watch-flexy #secondary,
            ytd-watch-flexy #related,
            .html5-endscreen.ytp-player-content,
            .ytp-ce-element {
                display: none !important;
            }
            ytd-watch-flexy[flexy]:not([theater]):not([fullscreen]) #primary.ytd-watch-flexy {
                max-width: min(1160px, calc(100vw - 48px)) !important;
                margin-inline: auto !important;
            }
        `);
    }

    // --- 4.2c. Тихая очистка трекинговых параметров URL ---

    const TRACKING_PARAM_NAMES = new Set([
        'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
        'utm_id', 'utm_name', 'utm_reader', 'utm_viz_id', 'utm_pubreferrer', 'utm_swu',
        'fbclid', 'gclid', 'dclid', 'gbraid', 'wbraid', 'msclkid',
        'yclid', 'ymclid', 'ysclid', 'igshid', 'igs',
        'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'mkt_tok', 'vero_id',
        'oly_enc_id', 'oly_anon_id', 'rb_clickid', '_openstat', 'wickedid',
        'twclid', 'ttclid', 'li_fat_id', 's_kwcid'
    ]);

    let cleanUrlActive = false;
    let cleanUrlCopyHandler = null;

    function stripTrackingFromUrlString(rawUrl) {
        if (typeof rawUrl !== 'string' || !rawUrl) return rawUrl;
        try {
            const parsed = new URL(rawUrl, location.href);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return rawUrl;
            const h = parsed.hostname.toLowerCase();
            const isYtHost = /(^|\.)youtube\.com$/.test(h) || h === 'youtu.be';
            let changed = false;

            Array.from(parsed.searchParams.keys()).forEach(key => {
                const lower = key.toLowerCase();
                if (TRACKING_PARAM_NAMES.has(lower)) {
                    parsed.searchParams.delete(key);
                    changed = true;
                } else if (isYtHost && (lower === 'si' || lower === 'embeds_referring_euri' || (lower === 'feature' && parsed.searchParams.get(key) === 'shared'))) {
                    parsed.searchParams.delete(key);
                    changed = true;
                }
            });

            return changed ? parsed.toString() : rawUrl;
        } catch (_) {
            return rawUrl;
        }
    }

    function cleanCurrentLocationUrl() {
        if (!globalSettings.cleanTrackingUrl) return false;
        try {
            const current = location.href;
            const cleaned = stripTrackingFromUrlString(current);
            if (cleaned && cleaned !== current) {
                const parsed = new URL(cleaned);
                const nextRel = parsed.pathname + parsed.search + parsed.hash;
                history.replaceState(history.state, '', nextRel);
                return true;
            }
        } catch (_) {}
        return false;
    }

    function applyCleanTrackingUrl() {
        cleanCurrentLocationUrl();
        if (cleanUrlActive) return;
        cleanUrlActive = true;
        window.addEventListener('popstate', cleanCurrentLocationUrl);
        window.addEventListener('hashchange', cleanCurrentLocationUrl);
        window.addEventListener('yt-navigate-finish', cleanCurrentLocationUrl);
        cleanUrlCopyHandler = function (e) {
            if (!e.clipboardData) return;
            const sel = String(window.getSelection ? window.getSelection() : '').trim();
            if (!/^https?:\/\/\S+$/i.test(sel)) return;
            const cleaned = stripTrackingFromUrlString(sel);
            if (cleaned !== sel) {
                e.preventDefault();
                e.clipboardData.setData('text/plain', cleaned);
            }
        };
        document.addEventListener('copy', cleanUrlCopyHandler, true);
    }

    function removeCleanTrackingUrl() {
        if (!cleanUrlActive) return;
        cleanUrlActive = false;
        window.removeEventListener('popstate', cleanCurrentLocationUrl);
        window.removeEventListener('hashchange', cleanCurrentLocationUrl);
        window.removeEventListener('yt-navigate-finish', cleanCurrentLocationUrl);
        if (cleanUrlCopyHandler) {
            document.removeEventListener('copy', cleanUrlCopyHandler, true);
            cleanUrlCopyHandler = null;
        }
    }

    function syncVideoControlListeners() {
        const wantWheel = (isYouTube && ytSettings.wheelSpeed) || globalSettings.globalVideoSpeed;
        const wantHotkeys = (isYouTube && ytSettings.speedHotkeys) || globalSettings.globalVideoSpeed;
        if (wantWheel) applyWheelSpeed(); else removeWheelSpeed();
        if (wantHotkeys) applySpeedHotkeys(); else removeSpeedHotkeys();
        if (globalSettings.globalPiPHotkey && pipSupported) applyPiPHotkey(); else removePiPHotkey();
    }

    function syncGlobalFeatures() {
        syncVideoControlListeners();
        if (globalSettings.cleanTrackingUrl) applyCleanTrackingUrl(); else removeCleanTrackingUrl();
    }

    // --- 4.3. Перевод комментариев (debounce + учёт переиспользования узлов YouTube) ---

    let translateObserver = null;
    let translateScanTimer = null;

    function isRussian(text) {
        const value = (text || '').toLowerCase();
        if (/[іїєґўђјљњћќџѝ]/i.test(value)) return false;
        const cyr = (value.match(/[а-яё]/g) || []).length;
        if (cyr === 0) return false;
        const lat = (value.match(/[a-z]/g) || []).length;
        return cyr >= lat;
    }

    function getTranslationCache() {
        const cache = gmGet(TRANSLATION_CACHE_KEY, {});
        return cache && typeof cache === 'object' && !Array.isArray(cache) ? cache : {};
    }

    function saveTranslationCache(cache) {
        const trimmed = Object.fromEntries(Object.entries(cache).slice(-300));
        gmSet(TRANSLATION_CACHE_KEY, trimmed);
    }

    function translateText(text, targetLang, callback) {
        // Безопасная обрезка по кодовым точкам Unicode без разрезания эмодзи (суррогатных пар)
        const input = Array.from(text || '').slice(0, 1500).join('');
        if (!input) { callback(null); return; }
        const cache = getTranslationCache();
        const cacheKey = targetLang + ':' + input;
        if (cache[cacheKey]) {
            callback(cache[cacheKey]);
            return;
        }
        const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl='
            + encodeURIComponent(targetLang) + '&dt=t&q=' + encodeURIComponent(input);
        GM_xmlhttpRequest({
            method: 'GET',
            url,
            onload(response) {
                try {
                    const data = JSON.parse(response.responseText);
                    let translated = '';
                    if (data && Array.isArray(data[0])) {
                        for (let i = 0; i < data[0].length; i++) {
                            if (data[0][i] && data[0][i][0]) translated += data[0][i][0];
                        }
                    }
                    if (translated) {
                        cache[cacheKey] = translated;
                        saveTranslationCache(cache);
                    }
                    callback(translated || null);
                } catch (_) {
                    callback(null);
                }
            },
            onerror() {
                callback(null);
            }
        });
    }

    function applyTranslateUIStyle() {
        setManagedStyle('yt-translate-ui', `
            .retube-translate-wrapper { margin-top: 6px; }
            .retube-translate-btn {
                display: inline-block; padding: 3px 10px; font-size: 12px;
                font-family: Roboto, system-ui, sans-serif;
                background: var(--yt-spec-badge-chip-background, #8882); color: var(--yt-spec-text-primary, inherit);
                border: 0; border-radius: 8px; cursor: pointer;
            }
            .retube-translate-btn:hover { background: var(--yt-spec-10-percent-layer, #8884); }
            .retube-translation-box {
                display: none; margin-top: 8px; padding: 10px 12px;
                background: var(--yt-spec-badge-chip-background, #8882); overflow-wrap: anywhere;
                border-radius: 8px; font-size: 14px; line-height: 1.5; color: var(--yt-spec-text-primary, inherit);
                white-space: pre-wrap; font-family: Roboto, system-ui, sans-serif;
            }
        `);
    }

    function scanCommentsForTranslation() {
        if (!managedStyles.has('yt-translate-ui')) applyTranslateUIStyle();

        const comments = document.querySelectorAll('ytd-comment-view-model #content-text, ytd-comment-renderer #content-text');
        comments.forEach(textEl => {
            const currentText = (textEl.textContent || '').trim();
            if (textEl.dataset.btSourceText === currentText) return;

            // Если YouTube переиспользовал DOM-узел комментария для нового видео — очищаем старую кнопку/перевод
            const nextSibling = textEl.nextElementSibling;
            if (nextSibling && nextSibling.classList.contains('retube-translate-wrapper')) {
                nextSibling.remove();
            }
            textEl.dataset.btSourceText = currentText;

            if (!currentText || isRussian(currentText)) return;

            const wrapper = document.createElement('div');
            wrapper.className = 'retube-translate-wrapper';

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'retube-translate-btn';
            btn.textContent = 'Перевести';

            const box = document.createElement('div');
            box.className = 'retube-translation-box';

            let translatedForText = '';
            let loading = false;

            btn.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                if (loading) return;

                const liveText = (textEl.textContent || '').trim();
                if (translatedForText && translatedForText === liveText) {
                    const visible = box.style.display !== 'none';
                    box.style.display = visible ? 'none' : 'block';
                    btn.textContent = visible ? 'Показать перевод' : 'Скрыть перевод';
                    return;
                }

                loading = true;
                btn.disabled = true;
                btn.textContent = 'Перевод…';
                box.style.display = 'block';
                box.textContent = 'Перевод…';

                translateText(liveText, 'ru', result => {
                    loading = false;
                    btn.disabled = false;
                    if (result) {
                        translatedForText = liveText;
                        box.textContent = result;
                        btn.textContent = 'Скрыть перевод';
                    } else {
                        box.textContent = 'Не удалось перевести. Попробуйте позже.';
                        btn.textContent = 'Повторить';
                    }
                });
            });

            wrapper.append(btn, box);
            if (textEl.parentNode) textEl.parentNode.insertBefore(wrapper, textEl.nextSibling);
        });
    }

    function scheduleCommentScan() {
        clearTimeout(translateScanTimer);
        translateScanTimer = setTimeout(scanCommentsForTranslation, 180);
    }

    function resetRecycledComments() {
        document.querySelectorAll('.retube-translate-wrapper').forEach(el => el.remove());
        document.querySelectorAll('[data-bt-source-text]').forEach(el => { delete el.dataset.btSourceText; });
        scheduleCommentScan();
    }

    function applyTranslateComments() {
        if (translateObserver || !document.body) return;
        scanCommentsForTranslation();
        translateObserver = new MutationObserver(mutations => {
            const relevant = mutations.some(m => {
                const t = m.target;
                if (!t || t.nodeType !== 1) return false;
                if (t.closest && t.closest('#movie_player, .retube-translate-wrapper')) return false;
                return true;
            });
            if (relevant) scheduleCommentScan();
        });
        translateObserver.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('yt-navigate-finish', resetRecycledComments);
    }

    function removeTranslateComments() {
        clearTimeout(translateScanTimer);
        if (translateObserver) {
            translateObserver.disconnect();
            translateObserver = null;
        }
        window.removeEventListener('yt-navigate-finish', resetRecycledComments);
        removeManagedStyle('yt-translate-ui');
        document.querySelectorAll('.retube-translate-wrapper').forEach(el => el.remove());
        document.querySelectorAll('[data-bt-source-text]').forEach(el => { delete el.dataset.btSourceText; });
    }

    function syncYouTubeFeatures() {
        if (!isYouTube) return;
        if (ytSettings.smoothAnim) applySmoothAnimations(); else removeManagedStyle('yt-smooth');
        applyHideElementsCSS();
        if (ytSettings.compactMode) applyCompactMode(); else removeManagedStyle('yt-compact');
        if (ytSettings.focusMode) applyFocusMode(); else removeManagedStyle('yt-focus');
        if (ytSettings.autoQuality) applyAutoQuality(); else removeAutoQuality();
        if (ytSettings.autoTheater) applyAutoTheater(); else removeAutoTheater();
        if (ytSettings.videoScreenshot) applyVideoScreenshotFeature(); else removeVideoScreenshotFeature();
        if (ytSettings.rememberChannelSpeed) applyChannelSpeedMemory(); else removeChannelSpeedMemory();
        syncVideoControlListeners();
        if (ytSettings.translateComments) applyTranslateComments(); else removeTranslateComments();
    }

    // --- 4.4. Экспорт и импорт настроек в JSON ---

    let standaloneImportInput = null;

    function buildSettingsExportObject() {
        const storedYt = isYouTube ? ytSettings : gmGet(YT_SETTINGS_KEY, null);
        const exportedYtSettings = {};
        Object.keys(DEFAULT_YT_SETTINGS).forEach(key => {
            const val = storedYt && typeof storedYt === 'object' && storedYt[key] !== undefined
                ? storedYt[key]
                : DEFAULT_YT_SETTINGS[key];
            exportedYtSettings[key] = Boolean(val);
        });

        const exportedGlobalSettings = {};
        Object.keys(DEFAULT_GLOBAL_SETTINGS).forEach(key => {
            exportedGlobalSettings[key] = Boolean(globalSettings[key]);
        });

        const rawQuality = isYouTube ? selectedQuality : gmGet(YT_QUALITY_KEY, 'hd1080');
        const exportedQuality = Object.hasOwn(QUALITY_MAP, rawQuality) ? rawQuality : 'hd1080';

        const exportedSpeedStep = [0.05, 0.1, 0.25, 0.5].includes(speedStep) ? speedStep : 0.25;

        const savedPos = gmGet(PANEL_POS_KEY, null);
        const exportedPos = savedPos && Number.isFinite(Number(savedPos.left)) && Number.isFinite(Number(savedPos.top))
            ? { left: Math.round(Number(savedPos.left)), top: Math.round(Number(savedPos.top)) }
            : null;

        return {
            app: 'Browser Tweaks',
            schemaVersion: 2,
            scriptVersion: SCRIPT_VERSION,
            exportedAt: new Date().toISOString(),
            font: {
                enabled: fontEnabled,
                family: fontFamily,
                intensity: fontIntensity,
                excludedHosts: getExcludedHosts(),
                siteIntensity: getSiteIntensityMap()
            },
            global: {
                settings: exportedGlobalSettings
            },
            youtube: {
                settings: exportedYtSettings,
                quality: exportedQuality,
                speedStep: exportedSpeedStep,
                channelSpeeds: getChannelSpeedsMap()
            },
            ui: {
                panelPosition: exportedPos,
                panelHotkey
            }
        };
    }

    function exportSettingsToJsonFile(showFeedback = true) {
        const jsonText = JSON.stringify(buildSettingsExportObject(), null, 2);
        const dateStamp = new Date().toISOString().slice(0, 10);
        const filename = `browser-tweaks-settings-${dateStamp}.json`;
        try {
            const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            link.style.display = 'none';
            (document.body || document.documentElement).appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => {
                try { URL.revokeObjectURL(url); } catch (_) {}
            }, 1500);
            if (showFeedback) showOSD('Настройки экспортированы в JSON', 'on');
            return { ok: true, filename, jsonText };
        } catch (_) {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                navigator.clipboard.writeText(jsonText).then(
                    () => { if (showFeedback) showOSD('JSON настроек скопирован в буфер обмена', 'on'); },
                    () => { if (showFeedback) showOSD('Не удалось экспортировать настройки', 'off'); }
                );
                return { ok: true, clipboard: true, jsonText };
            }
            if (showFeedback) showOSD('Не удалось экспортировать настройки', 'off');
            return { ok: false };
        }
    }

    function applyPanelSavedPosition(pos) {
        if (!panelEl) return;
        if (pos && Number.isFinite(Number(pos.left)) && Number.isFinite(Number(pos.top))) {
            panelEl.style.left = Math.round(Number(pos.left)) + 'px';
            panelEl.style.top = Math.round(Number(pos.top)) + 'px';
            panelEl.style.right = 'auto';
        } else {
            panelEl.style.left = Math.max(8, window.innerWidth - panelEl.offsetWidth - 22) + 'px';
            panelEl.style.top = '32px';
            panelEl.style.right = 'auto';
        }
        clampPanelPosition();
    }

    function applyImportedSettingsObject(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            throw new Error('Некорректный JSON-объект');
        }
        let recognizedCount = 0;

        if (data.font && typeof data.font === 'object' && !Array.isArray(data.font)) {
            const family = normalizeFontName(data.font.family);
            if (family) {
                fontFamily = family;
                gmSet(FONT_FAMILY_KEY, family);
                recognizedCount++;
            }
            if (typeof data.font.enabled === 'boolean') {
                fontEnabled = data.font.enabled;
                gmSet(FONT_ENABLED_KEY, fontEnabled);
                recognizedCount++;
            }
            if (data.font.intensity === 'soft' || data.font.intensity === 'strong') {
                fontIntensity = data.font.intensity;
                gmSet(FONT_INTENSITY_KEY, fontIntensity);
                recognizedCount++;
            }
            if (Array.isArray(data.font.excludedHosts)) {
                const cleanedHosts = [...new Set(data.font.excludedHosts.map(normalizeHostInput).filter(Boolean))];
                gmSet(FONT_EXCLUDED_KEY, cleanedHosts);
                recognizedCount++;
            }
            if (data.font.siteIntensity && typeof data.font.siteIntensity === 'object' && !Array.isArray(data.font.siteIntensity)) {
                const cleanedSiteMap = {};
                Object.entries(data.font.siteIntensity).forEach(([k, v]) => {
                    const norm = normalizeHostInput(k);
                    if (norm && (v === 'soft' || v === 'strong')) cleanedSiteMap[norm] = v;
                });
                gmSet(FONT_SITE_INTENSITY_KEY, cleanedSiteMap);
                recognizedCount++;
            }
        }

        if (data.global && typeof data.global === 'object' && !Array.isArray(data.global)) {
            if (data.global.settings && typeof data.global.settings === 'object' && !Array.isArray(data.global.settings)) {
                const nextGlobal = Object.assign({}, DEFAULT_GLOBAL_SETTINGS, globalSettings);
                let globalMatched = false;
                Object.keys(DEFAULT_GLOBAL_SETTINGS).forEach(key => {
                    if (typeof data.global.settings[key] === 'boolean') {
                        nextGlobal[key] = data.global.settings[key];
                        globalMatched = true;
                    }
                });
                if (globalMatched) {
                    globalSettings = nextGlobal;
                    gmSet(GLOBAL_SETTINGS_KEY, nextGlobal);
                    recognizedCount++;
                }
            }
        }

        if (data.youtube && typeof data.youtube === 'object' && !Array.isArray(data.youtube)) {
            const currentStoredYt = isYouTube ? ytSettings : gmGet(YT_SETTINGS_KEY, null);
            const nextYt = Object.assign(
                {},
                DEFAULT_YT_SETTINGS,
                currentStoredYt && typeof currentStoredYt === 'object' ? currentStoredYt : {}
            );
            if (data.youtube.settings && typeof data.youtube.settings === 'object' && !Array.isArray(data.youtube.settings)) {
                let ytKeyMatched = false;
                Object.keys(DEFAULT_YT_SETTINGS).forEach(key => {
                    if (typeof data.youtube.settings[key] === 'boolean') {
                        nextYt[key] = data.youtube.settings[key];
                        ytKeyMatched = true;
                    }
                });
                if (ytKeyMatched) {
                    ytSettings = nextYt;
                    gmSet(YT_SETTINGS_KEY, nextYt);
                    recognizedCount++;
                }
            }
            if (Object.hasOwn(QUALITY_MAP, data.youtube.quality)) {
                selectedQuality = data.youtube.quality;
                gmSet(YT_QUALITY_KEY, selectedQuality);
                recognizedCount++;
            }
            if (data.youtube.speedStep !== undefined) {
                const stepNum = Number(data.youtube.speedStep);
                if ([0.05, 0.1, 0.25, 0.5].includes(stepNum)) {
                    speedStep = stepNum;
                    gmSet(YT_SPEED_STEP_KEY, stepNum);
                    recognizedCount++;
                }
            }
            if (data.youtube.channelSpeeds && typeof data.youtube.channelSpeeds === 'object' && !Array.isArray(data.youtube.channelSpeeds)) {
                const cleanMap = {};
                Object.entries(data.youtube.channelSpeeds).slice(-200).forEach(([k, v]) => {
                    const num = Number(v);
                    if (typeof k === 'string' && k && Number.isFinite(num) && num >= 0.25 && num <= 4) {
                        cleanMap[k] = Math.round(num * 100) / 100;
                    }
                });
                gmSet(YT_CHANNEL_SPEEDS_KEY, cleanMap);
                lastAppliedChannelSpeedToken = '';
                recognizedCount++;
            }
        }

        if (data.ui && typeof data.ui === 'object' && !Array.isArray(data.ui)) {
            if (data.ui.panelPosition === null) {
                gmSet(PANEL_POS_KEY, null);
                applyPanelSavedPosition(null);
                recognizedCount++;
            } else if (data.ui.panelPosition && typeof data.ui.panelPosition === 'object') {
                const left = Number(data.ui.panelPosition.left);
                const top = Number(data.ui.panelPosition.top);
                if (Number.isFinite(left) && Number.isFinite(top)) {
                    const saved = { left: Math.round(left), top: Math.round(top) };
                    gmSet(PANEL_POS_KEY, saved);
                    applyPanelSavedPosition(saved);
                    recognizedCount++;
                }
            }
            if (typeof data.ui.panelHotkey === 'string' && Object.hasOwn(PANEL_HOTKEYS, data.ui.panelHotkey)) {
                panelHotkey = data.ui.panelHotkey;
                gmSet(PANEL_HOTKEY_KEY, panelHotkey);
                recognizedCount++;
            }
        }

        if (recognizedCount === 0) {
            throw new Error('Файл не содержит настроек Browser Tweaks');
        }

        applyGlobalFont();
        syncFontUI();
        syncGlobalFeatures();
        syncGlobalToolsUI();
        if (isYouTube) {
            syncYouTubeFeatures();
            if (ytSettings.autoQuality) setPreferredQuality();
            if (ytSettings.rememberChannelSpeed) scheduleChannelSpeedRestore();
        }
    }

    function importSettingsFromJsonText(jsonText, showFeedback = true) {
        try {
            const parsed = JSON.parse(String(jsonText || ''));
            applyImportedSettingsObject(parsed);
            if (showFeedback) showOSD('Настройки успешно импортированы', 'on');
            return { ok: true };
        } catch (err) {
            const msg = err && err.message && err.message.includes('Browser Tweaks')
                ? err.message
                : 'Ошибка импорта: неверный JSON-файл';
            if (showFeedback) showOSD(msg, 'off');
            return { ok: false, error: msg };
        }
    }

    function createImportFileInput() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.display = 'none';
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            input.value = '';
            if (!file) return;
            if (typeof file.text === 'function') {
                file.text().then(
                    text => importSettingsFromJsonText(text, true),
                    () => showOSD('Не удалось прочитать файл', 'off')
                );
            } else if (typeof FileReader !== 'undefined') {
                const reader = new FileReader();
                reader.onload = () => importSettingsFromJsonText(String(reader.result || ''), true);
                reader.onerror = () => showOSD('Не удалось прочитать файл', 'off');
                reader.readAsText(file);
            }
        });
        return input;
    }

    function openSettingsImportPicker() {
        if (uiRefs && uiRefs.importFileInput) {
            uiRefs.importFileInput.click();
            return;
        }
        const root = ensureShadowHost();
        if (!root) return;
        if (!standaloneImportInput) {
            standaloneImportInput = createImportFileInput();
            root.appendChild(standaloneImportInput);
        }
        standaloneImportInput.click();
    }

    // ==========================================
    // 5. ЛЕНИВЫЙ РЕНДЕР ПАНЕЛИ НАСТРОЕК (SHADOW DOM)
    // ==========================================

    function node(tag, className = '', text = '') {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text) el.textContent = text;
        return el;
    }

    const icons = {
        check: 'M5 12l4 4L19 6',
        sliders: 'M3 7h3m6 0h9M9 4a3 3 0 1 1 0 6 3 3 0 1 1 0-6ZM3 17h9m6 0h3m-6-3a3 3 0 1 1 0 6 3 3 0 1 1 0-6Z',
        close: 'M6 6l12 12M6 18 18 6',
        down: 'M6 9l6 6 6-6',
        download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
        upload: 'M12 15V3m-5 5 5-5 5 5M4 16v4h16v-4',
        shield: 'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5zM8.5 12l2.5 2.5 5-5'
    };

    function icon(name) {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', icons[name]);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '1.8');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        svg.append(path);
        return svg;
    }

    function button(text, action, className = 'action') {
        const btn = node('button', className, text);
        btn.type = 'button';
        btn.addEventListener('click', action);
        return btn;
    }

    function iconButton(name, title, action) {
        const btn = button('', action, 'icon-btn');
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.append(icon(name));
        return btn;
    }

    function section(parent) {
        const el = node('div', 'section');
        parent.append(el);
        return el;
    }

    function toggleRow(parent, title, description, onChange) {
        const label = node('label', 'row');
        const text = node('span', '', title);
        if (description) text.append(node('small', '', description));
        const input = node('input');
        input.type = 'checkbox';
        input.setAttribute('role', 'switch');
        input.addEventListener('change', () => onChange(input.checked));
        label.append(text, input);
        parent.append(label);
        return input;
    }

    function selectRow(parent, title, options, onChange) {
        const label = node('label', 'row');
        const select = node('select');
        for (const [value, text] of options) select.add(new Option(text, value));
        select.addEventListener('change', () => onChange(select.value));
        label.append(typeof title === 'string' ? node('span', '', title) : title, select);
        parent.append(label);
        return select;
    }

    function disclosure(parent, title, count) {
        const drawer = node('div', 'drawer');
        const content = node('div');
        const btn = button(title, () => {
            const open = drawer.classList.toggle('open');
            drawer.inert = !open;
            btn.setAttribute('aria-expanded', String(open));
        }, 'fold');
        btn.setAttribute('aria-expanded', 'false');
        if (count) btn.append(count);
        btn.append(icon('down'));
        drawer.inert = true;
        drawer.append(content);
        parent.append(btn, drawer);
        return content;
    }

    function buildFontPicker(parent, choose) {
        const row = node('div', 'row', 'Гарнитура');
        const trigger = uiRefs.family = button('', () => menu.hidden ? open() : close(), 'action font-trigger');
        const label = uiRefs.familyLabel = node('span', 'domain');
        trigger.append(label, icon('down'));
        trigger.setAttribute('role', 'combobox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', 'bt-fonts');
        row.append(trigger);
        parent.append(row);
        const menu = node('div', 'font-menu');
        menu.id = 'bt-fonts';
        menu.hidden = true;
        menu.setAttribute('role', 'listbox');
        menu.setAttribute('aria-label', 'Шрифты');
        panelEl.append(menu);
        const values = ['', ...FONT_CHOICES];
        let cursor = 0;
        function highlight(index, scroll = true) {
            menu.children[cursor].classList.remove('highlight');
            cursor = Math.max(0, Math.min(index, values.length - 1));
            const item = menu.children[cursor];
            item.classList.add('highlight');
            trigger.setAttribute('aria-activedescendant', item.id);
            if (scroll) {
                if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop - 5;
                if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
                    menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight + 5;
                }
            }
        }
        function outside(event) {
            const path = event.composedPath();
            if (!path.includes(menu) && !path.includes(trigger)) close();
        }
        function close() {
            menu.hidden = true;
            trigger.setAttribute('aria-expanded', 'false');
            trigger.removeAttribute('aria-activedescendant');
            window.removeEventListener('pointerdown', outside, true);
            window.removeEventListener('focusin', outside, true);
            window.removeEventListener('resize', close);
        }
        uiRefs.closeFonts = close;
        function open() {
            trigger.focus({ preventScroll: true });
            trigger.setAttribute('aria-expanded', 'true');
            const bounds = trigger.getBoundingClientRect();
            const panel = panelEl.getBoundingClientRect();
            const below = panel.bottom - bounds.bottom - 16;
            const above = bounds.top - panel.top - 16;
            menu.hidden = false;
            menu.classList.toggle('above', above > below);
            menu.style.right = Math.round(panel.right - bounds.right) + 'px';
            menu.style.maxHeight = Math.min(310, Math.max(above, below)) + 'px';
            menu.style.top = above > below ? 'auto' : Math.round(bounds.bottom - panel.top + 6) + 'px';
            menu.style.bottom = above > below ? Math.round(panel.bottom - bounds.top + 6) + 'px' : 'auto';
            const selected = FONT_CHOICES.includes(fontFamily) ? fontFamily : '';
            values.forEach((value, i) => menu.children[i].setAttribute('aria-selected', String(value === selected)));
            menu.scrollTop = 0;
            highlight(values.indexOf(selected));
            window.addEventListener('pointerdown', outside, true);
            window.addEventListener('focusin', outside, true);
            window.addEventListener('resize', close);
        }
        function commit(index) {
            close();
            choose(values[index]);
        }
        values.forEach((value, index) => {
            const item = node('div');
            item.id = 'bt-font-' + index;
            item.setAttribute('role', 'option');
            const letters = node('span', 'letters', 'Аа');
            letters.setAttribute('aria-hidden', 'true');
            if (value) letters.style.fontFamily = fontStack(value);
            item.append(letters, value === 'system-ui' ? 'Системный' : value || 'Свой шрифт…', icon('check'));
            item.addEventListener('pointermove', e => {
                if (index !== cursor && (e.movementX || e.movementY)) highlight(index, false);
            });
            item.addEventListener('mousedown', e => e.preventDefault());
            item.addEventListener('click', () => commit(index));
            menu.append(item);
        });
        trigger.addEventListener('keydown', e => {
            if (e.key === 'Tab') return close();
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(e.key)) return;
            e.preventDefault();
            if (menu.hidden) return open();
            if (e.key === 'Enter' || e.key === ' ') return commit(cursor);
            if (e.key === 'Home') return highlight(0);
            if (e.key === 'End') return highlight(values.length - 1);
            highlight(cursor + (e.key === 'ArrowDown' ? 1 : -1));
        });
    }

    function buildFontTab(page) {
        const main = section(page);
        uiRefs.font = toggleRow(main, '', '', checked => setGlobalFontEnabled(checked, false));
        const identity = main.querySelector('span');
        identity.className = 'identity';
        uiRefs.sample = node('span', 'sample', 'Аа');
        uiRefs.sample.setAttribute('aria-hidden', 'true');
        uiRefs.preview = node('small', 'preview');
        const name = node('span');
        name.append(node('strong', '', 'Шрифт для сайтов'), uiRefs.preview);
        identity.append(uiRefs.sample, name);
        uiRefs.font.setAttribute('aria-label', 'Заменять шрифт на сайтах');

        function chooseFamily(family) {
            if (!canRenderFamily(family)) {
                uiRefs.fontError.textContent = `Браузер не видит «${family}». Проверьте название и установку шрифта. Выбор не изменён.`;
                return false;
            }
            fontFamily = family;
            gmSet(FONT_FAMILY_KEY, family);
            applyGlobalFont();
            syncFontUI();
            return true;
        }
        buildFontPicker(main, value => {
            if (value) return chooseFamily(value);
            uiRefs.fontForm.hidden = false;
            uiRefs.localName.focus();
            uiRefs.localName.select();
        });
        const fontForm = uiRefs.fontForm = node('form', 'font-form');
        const localName = uiRefs.localName = node('input');
        localName.type = 'text';
        localName.maxLength = 80;
        localName.required = true;
        localName.spellcheck = false;
        localName.autocomplete = 'off';
        localName.placeholder = 'Например, Courier New';
        localName.setAttribute('aria-label', 'Название установленного шрифта');
        localName.addEventListener('input', () => {
            localName.setCustomValidity('');
            uiRefs.fontError.textContent = '';
        });
        const fields = node('div', 'actions');
        fields.append(localName, node('button', 'action', 'Применить'));
        fontForm.append(fields, node('small', '', 'Введите название семейства из настроек шрифтов системы.'));
        fontForm.addEventListener('submit', e => {
            e.preventDefault();
            const family = normalizeFontName(localName.value);
            if (!family) {
                localName.setCustomValidity('Укажите одно название шрифта без кавычек и запятых.');
                localName.reportValidity();
                return;
            }
            if (chooseFamily(family)) uiRefs.family.focus({ preventScroll: true });
        });
        uiRefs.fontError = node('div', 'font-error');
        uiRefs.fontError.setAttribute('role', 'status');
        main.append(fontForm, uiRefs.fontError);

        const scope = uiRefs.scope = node('div', 'scope');
        scope.setAttribute('role', 'radiogroup');
        scope.setAttribute('aria-label', 'Режим по умолчанию');
        for (const [value, title] of [['soft', 'Для чтения'], ['strong', 'Расширенный']]) {
            const label = node('label', '', title);
            const input = node('input');
            input.type = 'radio';
            input.name = 'font-scope';
            input.value = value;
            input.addEventListener('change', () => {
                fontIntensity = value;
                gmSet(FONT_INTENSITY_KEY, value);
                applyGlobalFont();
                syncFontUI();
            });
            label.append(input);
            scope.append(label);
        }
        uiRefs.scopeNote = node('div', 'note');
        main.append(scope, uiRefs.scopeNote);

        const sites = section(page);
        const site = node('span');
        const domain = node('span', 'domain', host || 'Этот сайт');
        domain.title = host;
        uiRefs.inherited = node('small');
        site.append(domain, uiRefs.inherited);
        uiRefs.site = selectRow(sites, site, [
            ['default', 'Как везде'], ['soft', 'Для чтения'], ['strong', 'Расширенный'], ['excluded', 'Шрифт сайта']
        ], setSiteMode);
        uiRefs.count = node('span', 'count');
        const drawer = disclosure(sites, 'Исключения', uiRefs.count);
        const form = node('form', 'actions');
        const input = uiRefs.exclInput = node('input');
        input.type = 'text';
        input.placeholder = 'Домен или URL';
        input.setAttribute('aria-label', 'Домен или URL');
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.required = true;
        const submit = node('button', 'action', 'Добавить');
        form.append(input, submit);
        form.addEventListener('submit', e => {
            e.preventDefault();
            const result = addExcludedHost(input.value, false);
            if (result.ok) input.value = '';
            else {
                input.setCustomValidity(result.reason === 'duplicate' ? 'Уже в списке' : 'Укажите домен, например example.org');
                input.reportValidity();
                input.setCustomValidity('');
            }
        });
        uiRefs.list = node('div');
        uiRefs.clear = button('Очистить исключения', () => {
            if (window.confirm('Удалить все исключения для шрифта?')) clearExcludedHosts();
        }, 'danger');
        drawer.append(form, uiRefs.list, uiRefs.clear);
        const hint = node('div', 'hint');
        hint.append(icon('shield'), 'Иконки, код и формулы сохраняют свой шрифт');
        sites.append(hint);
    }

    function syncGlobalToolsUI() {
        if (!uiRefs) return;
        for (const [key, input] of uiRefs.global) input.checked = !input.disabled && globalSettings[key];
        uiRefs.step.value = String(speedStep);
        uiRefs.hotkey.value = panelHotkey;
        uiRefs.key.textContent = getPanelHotkeyLabel();
        syncYouTubeUI();
    }

    function buildBrowserTab(page) {
        const video = section(page);
        function globalToggle(parent, key, title, hint) {
            uiRefs.global.set(key, toggleRow(parent, title, hint, enabled => {
                globalSettings[key] = enabled;
                gmSet(GLOBAL_SETTINGS_KEY, globalSettings);
                syncGlobalFeatures();
                syncGlobalToolsUI();
            }));
        }
        globalToggle(video, 'globalVideoSpeed', 'Скорость видео на всех сайтах', 'Shift + колесо или Ctrl + ↑ / ↓ / 0');
        uiRefs.step = selectRow(video, 'Шаг скорости', [0.05, 0.1, 0.25, 0.5].map(n => [n, String(n).replace('.', ',') + '×']), value => {
            speedStep = Number(value);
            gmSet(YT_SPEED_STEP_KEY, speedStep);
        });
        const pipHint = /Firefox\//.test(navigator.userAgent) ? 'В Firefox используйте Ctrl + Shift + ]' : 'Недоступно на этой странице';
        globalToggle(video, 'globalPiPHotkey', 'Картинка в картинке', pipSupported ? 'Alt + P' : pipHint);
        uiRefs.global.get('globalPiPHotkey').disabled = !pipSupported;
        const general = section(page);
        globalToggle(general, 'cleanTrackingUrl', 'Убирать метки из ссылок', 'Удаляет utm, fbclid и другие метки из адресной строки и скопированных URL.');
        uiRefs.hotkey = selectRow(general, 'Открыть панель', Object.entries(PANEL_HOTKEYS).map(([key, def]) => [key, def.label]), value => {
            panelHotkey = value;
            gmSet(PANEL_HOTKEY_KEY, value);
            syncGlobalToolsUI();
        });
        const keys = disclosure(general, 'Сочетания клавиш');
        for (const [title, key] of [['Шрифт на всех сайтах', 'Alt + Shift + F'], ['Исключить или вернуть сайт', 'Alt + Shift + U'], ['Закрыть панель', 'Esc']]) {
            const row = node('div', 'row', title);
            row.append(node('kbd', '', key));
            keys.append(row);
        }
        const backup = section(page);
        const actions = node('div', 'actions');
        const save = button('Экспорт JSON', () => exportSettingsToJsonFile());
        const load = button('Импорт JSON', openSettingsImportPicker);
        save.prepend(icon('download'));
        load.prepend(icon('upload'));
        actions.append(save, load);
        uiRefs.importFileInput = createImportFileInput();
        backup.append(actions, uiRefs.importFileInput);
    }

    function syncYouTubeUI() {
        if (!uiRefs || !isYouTube) return;
        for (const [key, input] of uiRefs.youtube) input.checked = ytSettings[key];
        for (const [key] of HIDE_SUBKEYS) uiRefs.youtube.get(key).disabled = !ytSettings.hideElements;
        uiRefs.speedControls.hidden = globalSettings.globalVideoSpeed;
        uiRefs.quality.value = selectedQuality;
        uiRefs.quality.disabled = !ytSettings.autoQuality;
        uiRefs.speedNote.textContent = globalSettings.globalVideoSpeed
            ? 'Колесо и клавиши включены для всех сайтов в разделе «Браузер».'
            : 'Шаг скорости меняется в разделе «Браузер».';
    }

    function buildYouTubeTab(page) {
        function ytToggle(parent, key, title, hint) {
            uiRefs.youtube.set(key, toggleRow(parent, title, hint, enabled => {
                ytSettings[key] = enabled;
                gmSet(YT_SETTINGS_KEY, ytSettings);
                syncYouTubeFeatures();
                syncYouTubeUI();
            }));
        }
        const player = section(page);
        ytToggle(player, 'autoQuality', 'Выбирать качество автоматически');
        uiRefs.quality = selectRow(player, 'Качество видео', Object.entries(QUALITY_MAP), value => {
            selectedQuality = value;
            gmSet(YT_QUALITY_KEY, value);
            if (ytSettings.autoQuality) setPreferredQuality();
        });
        ytToggle(player, 'autoTheater', 'Режим кинотеатра при запуске');
        ytToggle(player, 'videoScreenshot', 'Снимок кадра', 'Alt + Shift + S · PNG и буфер обмена');
        const speed = section(page);
        uiRefs.speedControls = node('div');
        speed.append(uiRefs.speedControls);
        ytToggle(uiRefs.speedControls, 'wheelSpeed', 'Скорость колесом мыши', 'Shift + колесо над видео');
        ytToggle(uiRefs.speedControls, 'speedHotkeys', 'Скорость с клавиатуры', 'Ctrl + ↑ / ↓ / 0');
        ytToggle(speed, 'rememberChannelSpeed', 'Запоминать скорость по каналам');
        uiRefs.speedNote = node('div', 'note');
        speed.append(uiRefs.speedNote);
        const layout = section(page);
        ytToggle(layout, 'focusMode', 'Режим фокуса', 'Скрывает рекомендации и заставки');
        ytToggle(layout, 'compactMode', 'Компактные отступы');
        ytToggle(layout, 'smoothAnim', 'Плавные переходы на странице');
        ytToggle(layout, 'translateComments', 'Перевод комментариев', 'По запросу через Google Translate');
        ytToggle(layout, 'hideElements', 'Скрывать элементы страницы');
        const categories = disclosure(layout, 'Что скрывать');
        for (const [key, title] of HIDE_SUBKEYS) ytToggle(categories, key, title);
        const reset = button('Сбросить настройки YouTube', () => {
            if (!window.confirm('Восстановить исходные настройки YouTube? Сохранённые скорости каналов останутся.')) return;
            ytSettings = { ...DEFAULT_YT_SETTINGS };
            selectedQuality = 'hd1080';
            gmSet(YT_SETTINGS_KEY, ytSettings);
            gmSet(YT_QUALITY_KEY, selectedQuality);
            syncYouTubeFeatures();
            syncYouTubeUI();
            showOSD('Настройки YouTube сброшены');
        }, 'danger');
        section(page).append(reset);
    }

    function ensureSettingsPanel() {
        const root = ensureShadowHost();
        if (!root || panelEl) return panelEl;
        uiRefs = { global: new Map(), youtube: new Map() };
        panelEl = node('div', 'bt-panel');
        panelEl.lang = 'ru';
        panelEl.setAttribute('role', 'dialog');
        panelEl.setAttribute('aria-label', 'Настройки Browser Tweaks');
        panelEl.inert = true;
        const header = node('header');
        uiRefs.key = node('kbd');
        header.append(icon('sliders'), node('strong', '', 'Browser Tweaks'), uiRefs.key, iconButton('close', 'Закрыть (Esc)', closePanel));
        const tabs = node('div');
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', 'Разделы настроек');
        const body = node('div', 'body');
        const pages = [['Шрифт', buildFontTab], ['Браузер', buildBrowserTab]];
        if (isYouTube) pages.push(['YouTube', buildYouTubeTab]);
        tabs.style.setProperty('--count', pages.length);
        let selected = -1;
        let resize;
        function activate(index) {
            if (selected === index) return;
            const from = body.offsetHeight;
            resize?.cancel();
            tabs.style.setProperty('--offset', index * 100 + '%');
            body.style.setProperty('--direction', index > selected ? '10px' : '-10px');
            pages.forEach((_, i) => {
                const tab = tabs.children[i];
                tab.setAttribute('aria-selected', String(index === i));
                tab.tabIndex = index === i ? 0 : -1;
                const page = body.children[i];
                page.hidden = i !== index;
                page.classList.toggle('enter', selected !== -1 && index === i);
            });
            body.scrollTop = 0;
            selected = index;
            const to = body.offsetHeight;
            if (from && from !== to && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
                resize = body.animate([{ height: from + 'px' }, { height: to + 'px' }], {
                    duration: 240, easing: 'cubic-bezier(.18,.82,.22,1)'
                });
            }
            clampPanelPosition();
        }
        pages.forEach(([title, build], i) => {
            const tab = button(title, () => activate(i), '');
            tab.id = 'tab-' + i;
            tab.setAttribute('role', 'tab');
            const page = node('div');
            page.id = 'page-' + i;
            page.setAttribute('role', 'tabpanel');
            page.setAttribute('aria-labelledby', tab.id);
            tab.setAttribute('aria-controls', page.id);
            tabs.append(tab);
            body.append(page);
            build(page);
        });
        tabs.addEventListener('keydown', e => {
            const n = pages.length;
            const index = { ArrowRight: (selected + 1) % n, ArrowLeft: (selected + n - 1) % n, Home: 0, End: n - 1 }[e.key];
            if (!Number.isInteger(index)) return;
            e.preventDefault();
            activate(index);
            tabs.children[index].focus();
        });
        panelEl.addEventListener('keydown', e => e.stopPropagation());
        const menuStep = wheelSteps();
        panelEl.addEventListener('wheel', e => {
            if (!e.deltaY || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            e.stopPropagation();
            const menu = e.target.closest('.font-menu');
            if (!menu) return;
            e.preventDefault();
            menu.scrollTop += menuStep(menu, e.deltaY) * menu.firstElementChild.offsetHeight * 2;
        }, { passive: false });
        body.addEventListener('scroll', uiRefs.closeFonts);
        panelEl.append(header, tabs, body);
        root.append(panelEl);
        activate(isYouTube ? 2 : 0);
        applyPanelSavedPosition(gmGet(PANEL_POS_KEY, null));
        makeDraggable(panelEl, header);
        new ResizeObserver(clampPanelPosition).observe(panelEl);
        return panelEl;
    }

    function togglePanel() {
        const panel = ensureSettingsPanel();
        if (!panel) return;
        if (panel.classList.contains('open')) return closePanel();
        uiRefs.previousFocus = document.activeElement;
        syncFontUI();
        syncGlobalToolsUI();
        panel.inert = false;
        panel.classList.add('open');
        clampPanelPosition();
        panel.querySelector('[role=tab][aria-selected=true]').focus({ preventScroll: true });
    }

    function closePanel() {
        const restore = document.activeElement === uiHost;
        uiRefs.closeFonts();
        panelEl.inert = true;
        panelEl.classList.remove('open');
        if (restore && uiRefs.previousFocus?.isConnected) uiRefs.previousFocus.focus({ preventScroll: true });
        uiRefs.previousFocus = null;
    }
    // ==========================================
    // 6. ГЛОБАЛЬНЫЕ ХОТКЕИ, МЕНЮ И СИНХРОНИЗАЦИЯ
    // ==========================================

    window.addEventListener('keydown', e => {
        if (e.altKey && e.shiftKey && e.code === 'KeyF' && !e.repeat && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            toggleGlobalFontEnabled(true);
            return;
        }
        if (e.altKey && e.shiftKey && e.code === 'KeyU' && !e.repeat && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            toggleFontExclusion();
            return;
        }
        const hotkeyMatcher = (PANEL_HOTKEYS[panelHotkey] || PANEL_HOTKEYS.F2).match;
        if (!e.repeat && hotkeyMatcher(e)) {
            e.preventDefault();
            e.stopPropagation();
            togglePanel();
            return;
        }
        if (e.key === 'Escape' && panelEl && panelEl.classList.contains('open')) {
            e.preventDefault();
            e.stopPropagation();
            if (uiRefs.family.getAttribute('aria-expanded') === 'true') return uiRefs.closeFonts();
            closePanel();
        }
    }, true);

    window.addEventListener('resize', () => {
        if (panelEl && panelEl.classList.contains('open')) clampPanelPosition();
    });

    if (typeof GM_registerMenuCommand === 'function') {
        try {
            GM_registerMenuCommand('Открыть / закрыть панель настроек', () => togglePanel());
            GM_registerMenuCommand('Вкл / выкл кастомный шрифт полностью (Alt+Shift+F)', () => toggleGlobalFontEnabled(true));
            GM_registerMenuCommand('Исключить / вернуть текущий сайт (Alt+Shift+U)', toggleFontExclusion);
            GM_registerMenuCommand('Экспорт настроек в JSON', () => exportSettingsToJsonFile(true));
            GM_registerMenuCommand('Импорт настроек из JSON', () => openSettingsImportPicker());
        } catch (_) {}
    }

    if (typeof GM_addValueChangeListener === 'function') {
        try {
            GM_addValueChangeListener(FONT_ENABLED_KEY, (_k, _oldV, newV, remote) => {
                if (!remote) return;
                fontEnabled = Boolean(newV);
                applyGlobalFont();
                syncFontUI();
            });
            GM_addValueChangeListener(FONT_EXCLUDED_KEY, (_k, _oldV, _newV, remote) => {
                if (!remote) return;
                applyGlobalFont();
                syncFontUI();
            });
            GM_addValueChangeListener(FONT_FAMILY_KEY, (_k, _oldV, newV, remote) => {
                if (!remote) return;
                fontFamily = normalizeFontName(newV) || DEFAULT_FONT;
                applyGlobalFont();
                syncFontUI();
            });
            GM_addValueChangeListener(FONT_SITE_INTENSITY_KEY, (_k, _oldV, _newV, remote) => {
                if (!remote) return;
                applyGlobalFont();
                syncFontUI();
            });
            GM_addValueChangeListener(FONT_INTENSITY_KEY, (_k, _oldV, newV, remote) => {
                if (!remote) return;
                if (newV === 'soft' || newV === 'strong') fontIntensity = newV;
                applyGlobalFont();
                syncFontUI();
            });
            GM_addValueChangeListener(GLOBAL_SETTINGS_KEY, (_k, _oldV, newV, remote) => {
                if (!remote || !newV || typeof newV !== 'object') return;
                globalSettings = Object.assign({}, DEFAULT_GLOBAL_SETTINGS, newV);
                syncGlobalFeatures();
                syncGlobalToolsUI();
            });
            GM_addValueChangeListener(PANEL_HOTKEY_KEY, (_k, _oldV, newV, remote) => {
                if (!remote || typeof newV !== 'string' || !Object.hasOwn(PANEL_HOTKEYS, newV)) return;
                panelHotkey = newV;
                syncGlobalToolsUI();
            });
            GM_addValueChangeListener(PANEL_POS_KEY, (_k, _oldV, newV, remote) => {
                if (!remote) return;
                applyPanelSavedPosition(newV);
            });
            GM_addValueChangeListener(YT_SPEED_STEP_KEY, (_k, _oldV, newV, remote) => {
                const num = Number(newV);
                if (!remote || ![0.05, 0.1, 0.25, 0.5].includes(num)) return;
                speedStep = num;
                syncGlobalToolsUI();
            });
            if (isYouTube) {
                GM_addValueChangeListener(YT_SETTINGS_KEY, (_k, _oldV, newV, remote) => {
                    if (!remote || !newV || typeof newV !== 'object') return;
                    ytSettings = Object.assign({}, DEFAULT_YT_SETTINGS, newV);
                    syncYouTubeFeatures();
                    syncYouTubeUI();
                });
                GM_addValueChangeListener(YT_QUALITY_KEY, (_k, _oldV, newV, remote) => {
                    if (!remote || !Object.hasOwn(QUALITY_MAP, newV)) return;
                    selectedQuality = newV;
                    syncYouTubeUI();
                    if (ytSettings.autoQuality) setPreferredQuality();
                });
                GM_addValueChangeListener(YT_CHANNEL_SPEEDS_KEY, (_k, _oldV, _newV, remote) => {
                    if (!remote) return;
                    lastAppliedChannelSpeedToken = '';
                    if (ytSettings.rememberChannelSpeed) scheduleChannelSpeedRestore();
                });
            }
        } catch (_) {}
    }

    syncGlobalFeatures();

    if (isYouTube) {
        const initYouTube = () => syncYouTubeFeatures();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initYouTube, { once: true });
        } else {
            initYouTube();
        }
    }
})();
