// A project-owned view: receives scene results, without querying the model.
export function mount(element, initial) {
  function update({ data }) {
    element.replaceChildren();
    for (const [alias, label] of [['people', 'People'], ['edges', 'Directed links'], ['groups', 'Shared groups']]) {
      const dataset = data[alias];
      const metric = document.createElement('div'); metric.className = 'metric';
      const value = document.createElement('strong'), name = document.createElement('span');
      value.textContent = `${dataset.rows.length}${dataset.truncated ? '+' : ''}`;
      name.textContent = label;
      metric.append(value, name); element.append(metric);
    }
  }
  update(initial);
  return { update, dispose() { element.replaceChildren(); } };
}
