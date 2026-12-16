'use strict';
const zh = document.documentElement.lang === 'zh-CN';
const steps = Array.from(document.querySelectorAll('[aria-controls]'));
const next = document.querySelector('[data-next]');
function select(active) {
  for (const step of steps) {
    const selected = step === active;
    step.setAttribute('aria-pressed', String(selected));
    document.getElementById(step.getAttribute('aria-controls')).hidden = !selected;
  }
  next.firstChild.textContent = active === steps[0]
    ? (zh ? '下一步' : 'Next step')
    : (zh ? '从头看' : 'Start over');
}
for (const step of steps) step.onclick = () => select(step);
next.onclick = () => select(steps.find(step => step.getAttribute('aria-pressed') === 'false'));

const state = document.querySelector('.state');
let reset;
for (const button of document.querySelectorAll('[data-copy]')) {
  button.onclick = async () => {
    const code = button.previousElementSibling;
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(code.textContent);
      state.textContent = zh ? '命令已复制' : 'Command copied';
    } catch {
      window.getSelection().selectAllChildren(code);
      state.textContent = zh ? '已选中命令，请手动复制。' : 'Command selected. Copy it manually.';
    }
    reset = setTimeout(() => { state.textContent = ''; }, 3000);
  };
}
