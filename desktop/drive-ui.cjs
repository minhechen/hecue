// Isolated dashboard preload. No drive API or secret is exposed to the page.
const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  const messages = {
    title: ['Use a synced folder', '使用网盘文件夹'],
    intro: [
      'Choose a private folder already mirrored by iCloud Drive, OneDrive or another service. Both computers can sync at different times.',
      '选择 iCloud 云盘、OneDrive 等服务已在两台电脑间同步的私有文件夹。两台电脑无需同时在线。',
    ],
    consent: [
      'Each computer uploads the chats it imports or captures. Chats and deletions are encrypted before entering the folder. Deletions sync both ways.',
      '每台电脑上传由本机导入或自动收集的对话。消息和删除记录先加密，再写入文件夹。删除操作会双向同步。',
    ],
    create: ['Create a folder exchange', '在文件夹中创建同步空间'],
    join: ['Paste key and choose folder', '粘贴密钥并选择文件夹'],
    second: [
      'On the second computer, copy the private setup key, then choose the same folder containing hecue-v1.',
      '在第二台电脑上复制私下传递的设置密钥，然后选择包含 hecue-v1 的同一文件夹。',
    ],
    running: [
      'Folder sync is on. Keep Hecue and your drive app running. Check Sync for the latest transfer.',
      '文件夹同步已开启。请保持 Hecue 和网盘客户端运行。可在“同步”中查看最近的传输。',
    ],
    secret: [
      'Each copy creates a new key valid for 24 hours. Send it privately to your other computer. Treat it like a password, even after use. Drive backups can keep copies of the invitation.',
      '每次复制会生成新的设置密钥，24 小时内有效。请私下传到另一台电脑。网盘备份可能保留邀请文件，使用后仍需像密码一样保密。',
    ],
    copy: ['Copy setup key', '复制设置密钥'],
    sync: ['Sync now', '立即同步'],
    stop: ['Stop folder sync', '停止文件夹同步'],
    copied: ['Key copied. Wait for the drive to sync before pasting.', '已复制密钥。请等网盘完成同步后再粘贴。'],
    folder: ['Check that the same folder is fully synced and writable. Try again.', '请检查两端是否选择了相同目录，并确认网盘已完成同步且允许写入，然后重试。'],
    key: ['Copy the latest setup key on this computer and try again.', '请在本机复制最新的设置密钥后重试。'],
    locked: ['Unlock your system key store and retry. Hecue needs it to protect your key.', '请解锁系统密钥存储后重试。Hecue 需要用它保护你的密钥。'],
    expired: ['This key expired. Copy a new key on the first computer.', '密钥已过期。请在第一台电脑上复制新密钥。'],
    existing: ['This folder already contains hecue-v1. Join with a key or choose a new folder.', '此目录已包含 hecue-v1。请使用密钥加入或选择新文件夹。'],
    paired: ['Disconnect your paired computer before enabling folder sync.', '请先解除电脑配对，再开启文件夹同步。'],
    busy: ['Please wait for this sync to finish.', '请等待本次同步完成。'],
    done: ['Done', '完成'],
  };
  const zh = () => document.documentElement.lang.startsWith('zh');
  const t = key => messages[key][Number(zh())];
  function el(type, className, text) {
    const node = document.createElement(type);
    node.className = className;
    if (text) node.textContent = t(text);
    return node;
  }
  const panel = el('dialog', 'panel');
  panel.id = 'drive-dialog';
  panel.setAttribute('aria-labelledby', 'drive-title');
  document.body.append(panel);
  const title = el('h2', '', 'title');
  title.id = 'drive-title';
  const note = el('p', 'hint');
  note.setAttribute('role', 'status');
  const controls = el('div', '');
  const done = el('button', 'secondary', 'done');
  done.onclick = () => panel.close();
  panel.append(title, controls, note, done);

  let pending = false;
  function action(name, style = 'secondary') {
    const button = el('button', style, name);
    button.onclick = event => {
      if (event.isTrusted && panel.open && button.checkVisibility()) perform(name);
    };
    return button;
  }
  async function perform(name) {
    if (pending) return;
    pending = true;
    panel.setAttribute('aria-busy', 'true');
    for (const button of controls.querySelectorAll('button')) button.disabled = true;
    note.className = 'hint';
    note.textContent = t('busy');
    let result;
    try {
      result = await ipcRenderer.invoke('hecue:drive', name, zh());
    } catch {}
    pending = false;
    panel.setAttribute('aria-busy', 'false');
    if (!result) {
      controls.replaceChildren();
      note.textContent = t('folder');
      return;
    }
    if (!result.active && result.issue === 'paired') {
      controls.replaceChildren();
    } else if (result.active) {
      controls.replaceChildren(el('p', '', 'running'), el('p', 'hint', 'secret'),
        action('copy', 'primary'), action('sync'), action('stop', 'secondary danger'));
    } else {
      controls.replaceChildren(el('p', '', 'intro'), el('p', 'hint', 'consent'),
        action('create', 'primary'), el('p', 'hint', 'second'), action('join'));
    }
    note.className = result.issue ? 'issue' : 'hint';
    note.textContent = result.issue ? t(result.issue) : name === 'copy' ? t('copied') : '';
  }
  const buttons = [el('button', 'secondary'), el('button', 'secondary')];
  document.getElementById('join-pair').after(buttons[0]);
  document.getElementById('sync-guide').before(buttons[1]);
  for (const button of buttons) {
    button.classList.add('open-drive');
    button.onclick = event => {
      if (!event.isTrusted || !button.checkVisibility() || panel.open) return;
      title.textContent = t('title');
      done.textContent = t('done');
      panel.showModal();
      perform('status');
    };
  }
  function translate() {
    for (const button of buttons) button.textContent = t('title');
  }
  new MutationObserver(translate).observe(document.documentElement, { attributeFilter: ['lang'] });
  translate();
});
