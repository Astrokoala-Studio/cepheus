import { display, renderValue } from '/cepheus/client.js';

export function mount(element, initial) {
  const table = document.createElement('table');
  table.className = 'cepheus-table';
  const caption = document.createElement('caption');
  table.append(caption);
  element.replaceChildren(table);
  function update({ data, options, context }) {
    const dataset = data.rows;
    if (!dataset?.columns || !dataset?.rows) { element.textContent = 'Table needs a rows dataset.'; return; }
    const header = document.createElement('thead'), body = document.createElement('tbody');
    const tr = document.createElement('tr');
    dataset.columns.forEach((field, index) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = options.labels?.[index] ?? (field.meta ? field.meta : field.property.join(' / '));
      tr.append(th);
    });
    header.append(tr);
    const idIndex = dataset.columns.findIndex((field) => field.meta === 'id');
    for (const row of dataset.rows) {
      const tr = document.createElement('tr');
      row.forEach((value, index) => {
        const td = document.createElement('td');
        if (index === idIndex) {
          const button = document.createElement('button');
          button.type = 'button'; button.textContent = display(value);
          button.addEventListener('click', () => context.select({ id: value }));
          td.append(button);
        } else { renderValue(td,value); }
        tr.append(td);
      });
      body.append(tr);
    }
    if (!dataset.rows.length) {
      const tr = body.insertRow(), td = tr.insertCell();
      td.colSpan = dataset.columns.length; td.textContent = 'No matching records.';
    }
    caption.textContent = `${dataset.rows.length} records${dataset.truncated ? ' · partial results; narrow the presentation query' : ''}`;
    table.replaceChildren(caption, header, body);
  }
  update(initial);
  return { update, dispose() { element.replaceChildren(); } };
}
