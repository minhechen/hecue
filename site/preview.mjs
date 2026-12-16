// Render each generated HTML document at 1280 x 640 to update docs/hecue*.png.
import { mkdirSync, writeFileSync } from 'node:fs';
const dist = new URL('../dist/', import.meta.url);
mkdirSync(dist, {recursive:true});
for (const zh of [false,true]) {
  const t = (en,cn) => zh ? cn : en;
  writeFileSync(new URL(t('hecue.html','hecue-zh.html'),dist), `<!doctype html>
<html lang="${t('en','zh-CN')}"><meta charset="utf-8">
<link rel="stylesheet" href="../site/home.css">
<style>
body{width:1280px;height:640px;position:relative;overflow:hidden}
.brand{position:absolute;left:70px;top:68px;font-size:36px;gap:14px}
main{position:absolute;top:180px;left:68px}
.art{position:absolute;width:565px;right:46px;top:146px}
.art:after{inset:-22% -15%}
h1{font-size:78px;margin:0 0 30px;line-height:1.05}
:lang(zh-CN) h1{font-size:72px}
p,:lang(zh-CN) p{font-size:24px;line-height:1.4;color:var(--soft)}
.repo{position:absolute;left:72px;bottom:64px;font:500 19px var(--mono);letter-spacing:-.025em;color:var(--green)}
</style>
<div class="brand"><img width="50" height="50" src="../web/icon.svg" alt="">Hecue</div>
<main><h1>${t('Ask in Codex.','在 Codex 提问，')}<br><em>${t('Find it in Cursor.','用 Cursor 找回。')}</em></h1>
<p>${t('Search Codex, Claude Code and Cursor chats<br>across computers. Sync with your own storage.','跨设备搜索 Codex、Claude Code 和 Cursor 的对话。<br>用自己的存储空间加密同步。')}</p></main>
<div class="art"><img src="../site/devices.svg" alt=""></div>
<div class="repo">github.com/minhechen/hecue</div></html>`);
}
