// node tests/browser-tweaks.cjs firefox | chrome  (playwright-core, installed browser)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, firefox } = require('playwright-core');
const script = path.join(__dirname, '../userscripts/browser-tweaks-unified.user.js');
const font = fs.readFileSync(path.join(__dirname, '../fonts/Ubuntu Light.woff2')).toString('base64');
const engine = process.argv[2] || 'firefox';

async function run(browser) {
    const page = await browser.newPage({ viewport: { width: 900, height: 820 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(4000);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
        <style>@font-face { font-family: CustomSymbols; src: local('Segoe MDL2 Assets'); font-weight: 900 }
        body { font: 16px Georgia } .zz { font-family: CustomSymbols; font-weight: 900 }
        .zz::before { content: '\\e001' } .lig { font-family: 'Material Symbols Rounded' }</style>
        <p>Чтение <b>текста</b> <span class="zz">&#xe710;</span><i class="lig">home</i></p>
        <p id="explicit" style="font-family:Arial">Текст со стилем сайта</p>
        <h2>Заголовок</h2><button class="zz">&#xe003;</button><div contenteditable><p>Редактор</p></div>
        <div class="katex"><p>Формула</p></div><pre><code>const x = 1;</code></pre><input id="field">` }));
    const panel = page.locator('.bt-panel');
    async function open(url, state = {}) {
        await page.goto(url);
        await page.evaluate(({ state, font }) => {
            window.values = state;
            window.listeners = {};
            window.GM_getResourceURL = () => 'data:font/woff2;base64,' + font;
            window.GM_getValue = (key, fallback) => structuredClone(values[key] ?? fallback);
            window.GM_setValue = (key, value) => { values[key] = structuredClone(value); };
            window.GM_addValueChangeListener = (key, cb) => { listeners[key] = cb; };
        }, { state, font });
        await page.addScriptTag({ path: script });
        await page.focus('#field');
        await page.keyboard.press('F2');
        await panel.waitFor();
    }
    async function capture(name) {
        if (!process.env.BT_SHOTS) return;
        await panel.evaluate(async el => {
            await document.fonts.ready;
            await Promise.allSettled(el.getAnimations({ subtree: true }).map(a => a.finished));
        });
        await panel.screenshot({ path: path.join(process.env.BT_SHOTS, `${engine}-${name}.png`) });
    }
    const family = selector => page.locator(selector).first().evaluate(el => getComputedStyle(el).fontFamily);
    const site = panel.locator('#page-0 select').last();
    const familySelect = panel.locator('.font-trigger');
    const ubuntu = /Ubuntu Light Custom/;
    await open('https://news.example.org/');
    assert.ok(await panel.evaluate(el => {
        const expected = CSS.supports('backdrop-filter', 'blur(1px)') && !matchMedia('(prefers-reduced-transparency: reduce)').matches;
        return (getComputedStyle(el).backdropFilter?.includes('blur(') || false) === expected;
    }));
    await capture('font');
    assert.match(await family('p'), ubuntu);
    assert.ok(await page.evaluate(async () => (await document.fonts.load('16px "Ubuntu Light Custom"', 'Чтение')).length));
    await familySelect.click();
    await capture('fonts');
    const listScroll = await panel.locator('.font-menu').evaluate(menu => {
        for (const deltaY of [110, 63, 44, 20, 6]) menu.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }));
        return menu.scrollTop / menu.firstElementChild.offsetHeight;
    });
    assert.equal(listScroll, 2);
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(), true);
    assert.equal(await panel.locator('.font-menu').isVisible(), false);
    await familySelect.click();
    await panel.getByRole('option', { name: 'Georgia', exact: true }).click();
    assert.match(await family('p'), /Georgia/);
    assert.equal(await page.locator('style[data-bt-style="font-face"]').count(), 0);
    assert.match(await family('.sample'), /Georgia/);
    assert.doesNotMatch(await family('.bt-panel'), /Georgia/);
    await familySelect.press('Enter');
    await familySelect.press('Home');
    await familySelect.press('Enter');
    const custom = panel.locator('.font-form input');
    await custom.fill('"; } body { color: red; }');
    await custom.press('Enter');
    assert.equal(await page.evaluate(() => values.bt_font_family), 'Georgia');
    await custom.fill('MissingFontFamily123456');
    await custom.press('Enter');
    assert.equal(await page.evaluate(() => values.bt_font_family), 'Georgia');
    assert.match(await panel.locator('.font-error').innerText(), /не видит/);
    await custom.fill('  "Courier New"  ');
    await custom.press('Enter');
    assert.match(await family('p'), /Courier New/);
    assert.match(await family('#explicit'), /Courier New/);
    await page.evaluate(() => {
        const el = document.createElement('p');
        el.id = 'late';
        el.style.fontFamily = 'Georgia';
        el.textContent = 'Добавлено после загрузки';
        document.body.append(el);
    });
    assert.match(await family('#late'), /Courier New/);
    await page.locator('#late').evaluate(el => { el.firstChild.data = '\ue710'; });
    assert.match(await family('#late'), /Georgia/);
    assert.equal(await panel.locator('.font-error').innerText(), '');
    assert.match(await family('.zz'), /CustomSymbols/);
    await capture('custom');
    await page.evaluate(() => listeners.bt_font_family('bt_font_family', '', 'Ubuntu Light', true));
    assert.match(await family('p'), ubuntu);
    assert.doesNotMatch(await family('h2'), ubuntu);
    await panel.getByText('Расширенный', { exact: true }).first().click();
    assert.match(await family('h2'), ubuntu);
    for (const sel of ['.zz', '.lig', 'button.zz', 'code', '[contenteditable] p', '.katex p']) {
        assert.doesNotMatch(await family(sel), ubuntu, sel);
    }
    assert.deepEqual(await page.locator('span.zz').evaluate(el => {
        const css = getComputedStyle(el, '::before');
        return [css.fontFamily, css.fontWeight];
    }), ['CustomSymbols', '900']);
    assert.equal(await page.locator('b').evaluate(el => getComputedStyle(el).fontWeight), '700');
    await page.evaluate(() => {
        const inserted = document.createElement('p');
        inserted.className = 'zz';
        inserted.textContent = '\ue710';
        document.body.append(inserted);
    });
    assert.match(await family('p.zz'), /CustomSymbols/);
    await site.selectOption('excluded');
    assert.equal(await page.locator('style[data-bt-style="font-face"]').count(), 0);
    await page.keyboard.press('Alt+Shift+u');
    assert.match(await family('p'), ubuntu);
    await panel.locator('#page-0 .fold').click();
    const input = panel.locator('.drawer input[type=text]');
    await input.fill('https://example.org/path');
    await input.press('Enter');
    assert.doesNotMatch(await family('p'), ubuntu);
    await site.selectOption('soft');
    assert.match(await family('p'), ubuntu);
    assert.deepEqual(await page.evaluate(() => values.unifiedUbuntuLightExcludedHosts), ['example.org']);
    await capture('sites');
    await site.selectOption('default');
    assert.doesNotMatch(await family('p'), ubuntu);
    await panel.locator('.entry button').click();
    await page.keyboard.press('Alt+Shift+f');
    assert.equal(await site.isDisabled(), true);
    await page.keyboard.press('Alt+Shift+f');
    assert.equal(await site.isDisabled(), false);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'field');
    await page.keyboard.press('F2');
    await page.keyboard.press('ArrowRight');
    assert.equal(await panel.locator('[role=tab][aria-selected=true]').innerText(), 'Браузер');
    await capture('browser');
    const header = await panel.locator('header').boundingBox();
    await page.mouse.move(header.x + 60, header.y + 25);
    await page.mouse.down();
    await page.mouse.move(160, 120, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => values.bt_panel_position?.left < 150);
    await panel.locator('input[type=file]').setInputFiles({ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        schemaVersion: 2, font: { enabled: false, intensity: 'soft' }, ui: { panelHotkey: 'CtrlShiftF2' }
    })) });
    await page.waitForFunction(() => values.bt_panel_hotkey === 'CtrlShiftF2');
    assert.doesNotMatch(await family('p'), ubuntu);
    const saved = page.waitForEvent('download');
    await panel.getByText('Экспорт JSON').click();
    const backup = JSON.parse(fs.readFileSync(await (await saved).path(), 'utf8'));
    assert.equal(backup.font.enabled, false);
    assert.equal(backup.font.family, 'Ubuntu Light');
    assert.equal(backup.ui.panelHotkey, 'CtrlShiftF2');
    await page.keyboard.press('Control+Shift+F2');
    await panel.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+Shift+F2');
    await panel.locator('input[type=file]').setInputFiles({ name: 'font.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        font: { enabled: true, family: 'Verdana' }
    })) });
    await page.waitForFunction(() => values.bt_font_family === 'Verdana');
    assert.match(await family('p'), /Verdana/);
    await open('https://www.youtube.com/watch?v=test', { unifiedUbuntuLightIntensity: 'strong', bt_global_settings: { globalVideoSpeed: true } });
    assert.match(await family('h2'), ubuntu);
    await capture('youtube');
    const yt = panel.locator('#page-2');
    const wheelTest = await page.evaluate(async () => {
        const player = document.createElement('div');
        player.id = 'movie_player';
        const video = document.createElement('video');
        player.append(video);
        document.body.append(player);
        const fire = (dy, shiftKey = true, target = video) => target.dispatchEvent(new WheelEvent('wheel', {
            deltaY: dy, shiftKey, bubbles: true, cancelable: true, composed: true
        }));
        const untouched = [fire(4, false), fire(9, true, document.querySelector('#browser-tweaks-root').shadowRoot.querySelector('header'))];
        for (const dy of [-32, -12, -9, -6, -3, -1]) fire(dy);
        const first = video.playbackRate;
        const cancelled = !fire(80);
        const reversed = video.playbackRate;
        await new Promise(resolve => setTimeout(resolve, 125));
        fire(25);
        return { untouched, first, cancelled, reversed, next: video.playbackRate };
    });
    assert.deepEqual(wheelTest, { untouched: [true, true], first: 1.25, cancelled: true, reversed: 1, next: .75 });
    assert.equal(await yt.locator('select').isDisabled(), true);
    const wheel = yt.getByText('Скорость колесом мыши');
    assert.equal(await wheel.isVisible(), false);
    await page.evaluate(() => listeners.bt_global_settings('bt_global_settings', {}, { globalVideoSpeed: false }, true));
    assert.equal(await wheel.isVisible(), true);
    await wheel.click();
    assert.equal(await page.evaluate(() => values.bt_youtube_settings.wheelSpeed), true);
    await yt.getByText('Выбирать качество автоматически').click();
    await yt.locator('select').selectOption('hd1440');
    assert.equal(await page.evaluate(() => values.bt_youtube_quality), 'hd1440');
    await yt.getByText('Скрывать элементы страницы').click();
    await yt.locator('.fold').click();
    await yt.locator('.drawer input').first().click();
    assert.equal(await page.evaluate(() => values.bt_youtube_settings.hidePlayerClutter), false);
    await capture('categories');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 440 });
    await panel.locator('#tab-0').click();
    await capture('narrow');
    await familySelect.click();
    await capture('narrow-menu');
    await panel.locator('.font-menu [role=option]').first().click();
    assert.equal(await custom.isVisible(), true);
    for (const tab of await panel.getByRole('tab').all()) {
        await tab.click();
        assert.ok(await panel.evaluate(el => {
            const r = el.getBoundingClientRect();
            const body = el.querySelector('.body');
            return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && body.scrollWidth <= body.clientWidth && !el.getAnimations({ subtree: true }).length;
        }));
    }
    assert.deepEqual(errors, []);
}

(async () => {
    const browser = engine === 'firefox' ? await firefox.launch() : await chromium.launch({ channel: engine });
    try { await run(browser); console.log(engine, 'PASS'); }
    finally { await browser.close(); }
})();
