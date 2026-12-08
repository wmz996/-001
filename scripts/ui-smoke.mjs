// 浏览器冒烟检查：不替代真机，只确认这一版能打开、能存、能搜、吸顶生效。
// 用法：python3 -m http.server 8123 & node scripts/ui-smoke.mjs
import pw from 'playwright';
const { chromium } = pw;

const BASE = process.env.BASE || 'http://127.0.0.1:8123/';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('#search', { state: 'visible' });
await page.waitForTimeout(600);

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

// 1. 打开新增，标题应已预填，不再有必填字样
await page.click('#fab-add');
await page.waitForSelector('#editor-dialog[open]');
const prefill = await page.inputValue('#title');
check('新增时标题已预填', Boolean(prefill.trim()), prefill);
check('标题旁没有“必填”', !(await page.locator('#editor-dialog label.field').first().innerText()).includes('必填'));
check('更多信息默认收起', !(await page.locator('.more-fields').evaluate(el => el.open)));

// 2. 清空标题直接保存
await page.fill('#title', '');
await page.click('#save-record');
await page.waitForFunction(() => !document.querySelector('#editor-dialog')?.open, null, { timeout: 8000 });
const firstTitle = await page.locator('.record-card .card-title, .record-card h3').first().innerText().catch(() => '');
check('清空标题也能保存', (await page.locator('.record-card').count()) >= 1, firstTitle);

// 3. 建一条带正文的文本记录，标题留空
await page.click('#fab-add');
await page.waitForSelector('#editor-dialog[open]');
await page.locator('.type-picker label', { hasText: '文本' }).click();
await page.fill('#text-content', '夜景 特写 长曝光 城市天台');
await page.fill('#title', '');
await page.click('#save-record');
await page.waitForFunction(() => !document.querySelector('#editor-dialog')?.open, null, { timeout: 8000 });

// 4. 多词搜索：两个词都对上才出现
await page.fill('#search', '夜景 特写');
await page.waitForTimeout(400);
const both = await page.locator('.record-card').count();
await page.fill('#search', '夜景 不存在的词');
await page.waitForTimeout(400);
const none = await page.locator('.record-card').count();
check('多词搜索：两词都命中才出', both >= 1 && none === 0, `命中 ${both} / 无关 ${none}`);
await page.fill('#search', '');
await page.waitForTimeout(300);

// 5. 自定义字段能被搜到
await page.click('#fab-add');
await page.waitForSelector('#editor-dialog[open]');
await page.$eval('.more-fields', el => { el.open = true; });
await page.click('#add-field');
await page.locator('[data-field-row]').last().locator('[data-field-part="name"]').fill('出版社');
await page.locator('[data-field-row]').last().locator('[data-field-part="value"]').fill('中华书局');
await page.fill('#title', '字段搜索测试');
await page.click('#save-record');
await page.waitForFunction(() => !document.querySelector('#editor-dialog')?.open, null, { timeout: 8000 });
await page.fill('#search', '中华书局');
await page.waitForTimeout(400);
check('自定义字段值可搜', (await page.locator('.record-card').count()) === 1, `${await page.locator('.record-card').count()} 条`);
await page.fill('#search', '');
await page.waitForTimeout(300);

// 6. 搜索框吸顶
const topbarH = await page.locator('.topbar').evaluate(el => el.offsetHeight);
await page.evaluate(() => window.scrollTo(0, 700));
await page.waitForTimeout(300);
const box = await page.locator('.searchbox').boundingBox();
const row = await page.locator('.search-row').boundingBox();
check('滚动后搜索框仍贴顶栏', row && row.y <= topbarH + 10 && box.y < 40, `row=${row?.y?.toFixed(1)} box=${box?.y?.toFixed(1)} topbar=${topbarH}`);
// 筛选按钮和搜索框同一行吸顶，滚动时不会被搜索框盖住
const filter = await page.locator('#toggle-filters').boundingBox();
check('筛选按钮与搜索同排吸顶', filter && row && Math.abs((filter.y + filter.height / 2) - (box.y + box.height / 2)) < 12, `filter=${filter?.y?.toFixed(1)} box=${box?.y?.toFixed(1)}`);

// 7. 标签条单行
const tagRows = await page.locator('.tag-chips').evaluate(el => getComputedStyle(el).gridTemplateRows.split(' ').length);
check('标签条单行横滑', tagRows === 1, `rows=${tagRows}`);

await page.screenshot({ path: 'shots/home.png', fullPage: false });
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: 'shots/home-top.png' });

check('无控制台错误', errors.length === 0, errors.join(' | '));
await browser.close();

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`);
process.exit(results.every(r => r.ok) ? 0 : 1);
