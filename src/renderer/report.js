'use strict';

const api = window.arkReport;
const byId = id => document.getElementById(id);
const send = byId('send');
const decline = byId('decline');
const closeButton = byId('close');

function explain({ event, reason }) {
  if (reason === 'model-load') return '干员模型加载失败，桌宠可能暂时无法显示。';
  if (reason === 'webgl-lost') return '画面渲染中断，桌宠可能暂时静止或消失。';
  const name = event === 'gpu' ? '图形进程' : '窗口渲染进程';
  const causes = {
    oom: '因内存不足退出', 'launch-failed': '未能启动', 'integrity-failure': '未通过系统完整性检查'
  };
  return name + (causes[reason] || '意外退出') + '，画面可能暂时无法正常显示。';
}

closeButton.addEventListener('click', api.close);
decline.addEventListener('click', api.close);
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') api.close();
});
send.addEventListener('click', () => {
  if (send.disabled) return;
  send.disabled = true;
  send.querySelector('span').textContent = '正在发送…';
  byId('hint').textContent = '已开始发送，关闭窗口不会撤回';
  decline.hidden = true;
  closeButton.focus();
  api.send();
});

api.init(({ data, localCode }) => {
  for (const key of ['version', 'platform', 'arch', 'event', 'reason']) byId(key).textContent = data[key];
  byId('summary').textContent = explain(data);
  if (localCode) {
    byId('code').textContent = localCode;
    byId('local').hidden = false;
  }
  send.disabled = false;
  decline.focus();
  api.display();
}, received => {
  document.body.dataset.state = received ? 'received' : 'failed';
  byId('headline').textContent = received ? '博士，报告已送达。' : '博士，暂时无法确认送达。';
  byId('summary').textContent = received ? '云端已接收这份报告，感谢你帮助我们排查问题。' : '本次发送未收到确认，系统不会自动重发。';
  byId('scope').textContent = '本次发送的 5 项信息';
  byId('hint').textContent = '';
  send.hidden = true;
  decline.hidden = false;
  decline.textContent = '知道了';
  decline.focus();
});
