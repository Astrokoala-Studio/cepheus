import { rows } from '/cepheus/client.js';

export function mount(element, initial) {
  const title = document.createElement('h2');
  const status = document.createElement('strong');
  const rule = document.createElement('p');
  const note = document.createElement('p');
  note.textContent = '这里只显示退款资格，不会发起退款。';
  element.replaceChildren(title, status, rule, note);

  function update({ scene, data }) {
    const [order] = rows(data.order);
    const [policy] = rows(data.rule);
    const current = !scene.model.stale && order && policy;
    const eligible = !!current && order.仓库收货 === true && order.质检通过 === true;
    title.textContent = order?.$id ?? '订单详情';
    element.dataset.eligible = String(eligible);
    rule.textContent = policy?.约束 ?? '';
    status.textContent = !current ? '缺少当前订单或退款规则'
      : order.仓库收货 !== true ? '待仓库收货'
      : order.质检通过 === false ? '质检未通过'
      : eligible ? '可退款' : '待质检';
  }

  update(initial);
  return { update };
}
