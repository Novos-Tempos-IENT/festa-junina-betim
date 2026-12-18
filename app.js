'use strict';

const content = document.querySelector('#content');
const navigation = document.querySelector('#navigation');
const message = document.querySelector('#message');
const account = document.querySelector('#account');
const whole = new Intl.NumberFormat('pt-BR');
const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const tabs = { ranking: 'Classificação', entry: 'Novo lançamento', history: 'Histórico', admin: 'Cadastros' };
let data, view = 'ranking', draft, filter = { day: '', group: '' };
let selectedClass, classDay = '';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const option = (value, name, selected = '') =>
  `<option value="${escape(value)}"${String(value) === String(selected) ? ' selected' : ''}>${escape(name)}</option>`;
const field = (name, title, attrs = '') =>
  `<label><span>${title}</span><input name="${name}" ${attrs}></label>`;
const value = text => `value="${escape(text)}"`;
const decimalText = text => escape(String(text).replace('.', ','));
const dateText = day => dates.format(new Date(day + 'T12:00:00Z'));
const admin = () => data?.user?.role === 'admin';
const button = (action, text, extra = '') => `<button class="secondary" type="button" data-action="${action}" ${extra}>${text}</button>`;

function points(raw) {
  const scaled = BigInt(raw);
  const decimal = String(scaled % 1000000n).padStart(6, '0').replace(/0+$/, '');
  return whole.format(scaled / 1000000n) + (decimal ? ',' + decimal : '');
}

function decimal(raw) {
  const clean = String(raw ?? '').trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(clean) || clean.length > 24) return null;
  const [integer, fraction = ''] = clean.split('.');
  const numerator = BigInt(integer + fraction);
  return numerator > 0n ? [numerator, 10n ** BigInt(fraction.length)] : null;
}

function preview(line) {
  const item = data.items.find(candidate => candidate.id === Number(line.item));
  const weight = decimal(line.weight);
  if (!item || item.unit !== 'kg' || !weight) return 0n;
  const [base, basePrecision] = decimal(item.base);
  const [rate, weightPrecision] = decimal(item.points);
  const sum = weight[0] * rate * basePrecision * 1000000n;
  const divisor = weight[1] * weightPrecision * base;
  return (sum + divisor / 2n) / divisor;
}

function notify(text = '', error = false) {
  message.hidden = !text;
  message.textContent = text;
  message.classList.toggle('error', error);
}

async function api(path, payload) {
  const response = await fetch('/api/' + path, payload && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function refresh() { data = await api('state'); }

function show(viewName, classId) {
  view = viewName;
  selectedClass = classId;
  classDay = '';
  notify();
  render();
  content.querySelector('h2')?.focus();
}

function render() {
  if (!data.user) {
    navigation.innerHTML = account.innerHTML = '';
    if (data.setup && !data.local) {
      content.innerHTML = '<section class="panel auth"><h2>Configuração inicial</h2><p>Crie a conta do administrador no computador em que o sistema está aberto, pelo endereço local.</p></section>';
      return;
    }
    content.innerHTML = `<form class="panel auth" data-form="${data.setup ? 'setup' : 'login'}">
      <h2>${data.setup ? 'Criar administrador' : 'Entrar no sistema'}</h2>
      <p class="muted">${data.setup ? 'Configure o acesso para cadastrar turmas, itens e operadores.' : 'Acesse os lançamentos e a classificação das turmas.'}</p>
      ${field('name', 'Usuário', 'required maxlength="60" autocomplete="username"')}
      ${field('password', 'Senha', 'required type="password" maxlength="128" ' +
        (data.setup ? 'minlength="10" autocomplete="new-password"' : 'autocomplete="current-password"'))}
      <button class="primary">${data.setup ? 'Criar conta e entrar' : 'Entrar'}</button>
    </form>`;
    return;
  }
  account.innerHTML = `<span>${escape(data.user.name)} · ${admin() ? 'Administrador' : 'Operador'}</span>${button('logout', 'Sair')}`;
  navigation.innerHTML = Object.entries(tabs).filter(([key]) => key !== 'admin' || admin())
    .map(([key, title]) => `<button type="button" data-view="${key}"${view === key ? ' aria-current="page"' : ''}>${title}</button>`).join('');
  if (view === 'entry') return renderEntry();
  if (view === 'history') return renderHistory();
  if (view === 'admin' && admin()) return renderAdmin();
  renderRanking();
}

function renderRanking() {
  const cards = data.categories.map((name, category) => {
    const groups = data.classes.filter(group => group.category === category).sort((a, b) => {
      const diff = BigInt(b.score) - BigInt(a.score);
      return diff === 0n ? a.name.localeCompare(b.name, 'pt-BR', { numeric: true }) : diff > 0n ? 1 : -1;
    });
    let position = 0;
    const rows = groups.map((group, index) => {
      if (index === 0 || group.score !== groups[index - 1].score) position = index + 1;
      return `<tr data-class-id="${group.id}"${position === 1 && group.score !== '0' ? ' class="leader"' : ''}><td>${position}º</td>
        <td><button class="class-link" type="button" aria-label="Ver lançamentos da turma ${escape(group.name)}">${escape(group.name)}</button></td>
        <td class="number">${points(group.score)}</td></tr>`;
    }).join('');
    return `<section class="panel"><h3>${escape(name)}</h3><div class="table-wrap"><table class="rank">
      <thead><tr><th scope="col">Posição</th><th scope="col">Turma</th><th scope="col" class="number">Total de pontos</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3">Nenhuma turma cadastrada.</td></tr>'}</tbody>
    </table></div></section>`;
  }).join('');
  const count = whole.format(data.entries.length);
  content.innerHTML = `<div class="heading"><div><h2 tabindex="-1">Classificação geral</h2>
    <p class="muted">${count} ${data.entries.length === 1 ? 'lançamento registrado' : 'lançamentos registrados'}</p></div>
    <button class="primary" type="button" data-view="entry">Novo lançamento</button></div>
    <div class="grid">${cards}</div>`;
}

function newDraft(day = today, group = '') {
  return { day, group, requestId: Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join(''),
    lines: [{ kind: '0', item: '', weight: '' }] };
}

function groupOptions(selected) {
  return data.categories.map((name, category) => `<optgroup label="${escape(name)}">${data.classes
    .filter(group => group.category === category).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }))
    .map(group => option(group.id, group.name, selected)).join('')}</optgroup>`).join('');
}

function renderEntry() {
  draft ??= newDraft();
  content.innerHTML = `<form class="panel" data-form="entries">
    <h2 tabindex="-1">Novo lançamento</h2><p class="muted">Registre o peso em kg de cada item da turma.</p>
    <div class="fields">
      ${field('day', 'Data', 'type="date" required ' + value(draft.day))}
      <label><span>Turma</span><select name="group" required>${option('', 'Selecione a turma', draft.group)}${groupOptions(draft.group)}</select></label>
    </div>
    <div class="lines">${draft.lines.map((line, index) => {
      const items = data.items.filter(item => item.kind === Number(line.kind) && item.unit === 'kg');
      const selected = items.find(item => item.id === Number(line.item));
      return `<div class="line" data-line="${index}">
        <label><span>Tipo</span><select name="kind">${data.kinds.map((kind, id) => option(id, kind, line.kind)).join('')}</select></label>
        <label><span>Item</span><select name="item" required>${option('', items.length ? 'Selecione o item' : 'Nenhum item cadastrado', line.item)}${items.map(item => option(item.id, item.name, line.item)).join('')}</select></label>
        ${field('weight', 'Peso (kg)', 'required inputmode="decimal" maxlength="24" ' + value(line.weight) + ' placeholder="0,000"')}
        ${button('remove-line', '×', 'aria-label="Remover item" ' + (draft.lines.length === 1 ? 'disabled' : ''))}
        <div class="line-points">${selected ? `${decimalText(selected.base)} kg = ${decimalText(selected.points)} pts · ` : ''}<output data-preview>${points(preview(line))} pts</output></div>
      </div>`;
    }).join('')}</div>
    <div class="actions entry-actions">${button('add-line', 'Adicionar item', draft.lines.length >= 100 ? 'disabled' : '')}
      <div class="total">Total do lançamento<output id="total">0 pts</output></div>
      <button class="primary">Salvar lançamento</button>
    </div>
  </form>`;
  updateTotal();
}

function updateTotal() {
  const total = draft.lines.reduce((sum, line) => sum + preview(line), 0n);
  document.querySelector('#total').textContent = points(total) + ' pts';
}

function entryRows() {
  const day = selectedClass ? classDay : filter.day;
  const group = selectedClass || Number(filter.group);
  const entries = data.entries.filter(entry => (!day || entry.day === day) &&
    (!group || entry.class_id === group));
  return entries.map(entry => {
    const cells = data.kinds.map((_, index) => {
      const lines = entry.lines.filter(line => line.kind === index);
      return `<td>${lines.length ? `<ul>${lines.map(line => `<li>${escape(line.name)}
        <small>${decimalText(line.quantity)} ${escape(line.unit)} · ${points(line.score)} pts</small></li>`).join('')}</ul>` : '—'}</td>`;
    }).join('');
    return `<tr class="entry"><td>${dateText(entry.day)}</td><td>${escape(entry.class_name)}<small>${escape(entry.operator)}</small></td>
      ${cells}<td class="number"><strong>${points(entry.score)}</strong></td>
      ${admin() ? `<td>${button('delete-entry', 'Excluir', `data-id="${entry.id}"`)}</td>` : ''}</tr>`;
  }).join('') || `<tr><td colspan="${admin() ? 7 : 6}">Nenhum lançamento encontrado.</td></tr>`;
}

function renderHistory() {
  const group = data.classes.find(row => row.id === selectedClass);
  const heading = group
    ? `<div><h2 tabindex="-1">${escape(group.name)}</h2>
        <p class="muted">${escape(data.categories[group.category])} · <strong>${points(group.score)} pts no total</strong></p></div>
       <button class="secondary" type="button" data-view="ranking">Voltar à classificação</button>`
    : `<div><h2 tabindex="-1">Histórico de lançamentos</h2>
        <p class="muted">Pesos e pontos de cada lançamento.</p></div>
       <button class="primary" type="button" data-view="entry">Novo lançamento</button>`;
  const groupFilter = `<label><span>Filtrar por turma</span><select name="group">${option('', 'Todas as turmas')}${groupOptions(filter.group)}</select></label>`;
  content.innerHTML = `<section class="panel"><div class="heading">${heading}</div>
    ${group ? '<h3>Lançamentos da turma</h3>' : ''}
    <div class="fields" id="filters">${field('day', 'Filtrar por data', 'type="date" ' + value(group ? classDay : filter.day))}
    ${group ? '' : groupFilter}</div>
    <div class="table-wrap"><table><thead><tr><th>Data</th><th>Turma</th><th>Prendas</th><th>Tarefas</th><th>Prendas relâmpago</th>
    <th class="number">Total de pontos</th>${admin() ? '<th>Ações</th>' : ''}</tr></thead><tbody id="entry-rows">${entryRows()}</tbody></table></div>
  </section>`;
}

function renderAdmin(editClass, editItem) {
  const group = editClass || {};
  const item = editItem || {};
  const editButton = (action, id) => button(action, 'Editar', `data-id="${id}"`);
  content.innerHTML = `<div class="heading"><div><h2 tabindex="-1">Cadastros</h2>
    <p class="muted">Gerencie as turmas, os itens e o acesso dos operadores.</p></div></div>
    <div class="grid">
      <section class="panel"><h3>${editClass ? 'Editar turma' : 'Cadastrar turma'}</h3>
      <form data-form="classes">${group.id ? `<input type="hidden" name="id" value="${group.id}">` : ''}
        ${field('name', 'Nome da turma', 'required maxlength="80" ' + value(group.name))}
        <label><span>Categoria</span><select name="category" required>${option('', 'Selecione')}${data.categories.map((name, id) => option(id, name, group.category)).join('')}</select></label>
        <div class="actions"><button class="primary">Salvar turma</button>${editClass ? button('cancel-edit', 'Cancelar') : ''}</div>
      </form>
      <div class="table-wrap spaced"><table><thead><tr><th>Turma</th><th>Categoria</th><th>Ações</th></tr></thead>
      <tbody>${data.classes.map(row => `<tr><td>${escape(row.name)}</td><td>${escape(data.categories[row.category])}</td>
        <td>${editButton('edit-class', row.id)}</td></tr>`).join('')}</tbody></table></div></section>
      <section class="panel"><h3>${editItem ? 'Editar item' : 'Cadastrar item'}</h3>
      <form data-form="items">${item.id ? `<input type="hidden" name="id" value="${item.id}">` : ''}
        ${editItem && item.unit !== 'kg' ? '<p class="muted">Defina um peso e os pontos correspondentes em kg para disponibilizar este item.</p>' : ''}
        ${field('name', 'Nome do item', 'required maxlength="100" ' + value(item.name))}
        <label><span>Tipo</span><select name="kind" required>${option('', 'Selecione')}${data.kinds.map((name, id) => option(id, name, item.kind)).join('')}</select></label>
        <div class="fields">
          ${field('base', 'Peso de referência (kg)', 'required inputmode="decimal" maxlength="24" placeholder="Ex. 1" ' + value(item.unit === 'kg' ? item.base : ''))}
          ${field('points', 'Pontos para esse peso', 'required inputmode="decimal" maxlength="24" ' + value(item.unit === 'kg' ? item.points : ''))}
        </div>
        <div class="actions"><button class="primary">Salvar item</button>${editItem ? button('cancel-edit', 'Cancelar') : ''}</div>
      </form>
      <div class="table-wrap spaced"><table><thead><tr><th>Item</th><th>Referência</th><th>Ações</th></tr></thead>
      <tbody>${data.items.map(row => `<tr><td><strong>${escape(row.name)}</strong><br><small>${escape(data.kinds[row.kind])}</small></td>
        <td>${row.unit === 'kg' ? `${decimalText(row.base)} kg = ${decimalText(row.points)} pts` : 'Configurar peso em kg'}</td><td>${editButton('edit-item', row.id)}</td></tr>`).join('')}</tbody></table></div>
      </section>
    </div>
    <form class="panel spaced" data-form="operators"><h3>Cadastrar operador</h3>
      <p class="muted">Operadores registram pesos e consultam a classificação e o histórico.</p>
      <div class="fields">${field('name', 'Usuário', 'required maxlength="60" autocomplete="off"')}
      ${field('password', 'Senha', 'required type="password" minlength="10" maxlength="128" autocomplete="new-password"')}</div>
      <button class="primary">Criar operador</button>
    </form>`;
}

document.addEventListener('click', async event => {
  const classRow = event.target.closest('[data-class-id]');
  if (classRow) return show('history', Number(classRow.dataset.classId));
  const target = event.target.closest('button');
  if (!target) return;
  if (target.dataset.view) return show(target.dataset.view);
  const action = target.dataset.action;
  const id = Number(target.dataset.id);
  try {
    if (action === 'add-line') {
      draft.lines.push({ kind: '0', item: '', weight: '' });
      renderEntry();
      content.querySelector('.line:last-child select').focus();
    }
    if (action === 'remove-line') {
      draft.lines.splice(Number(target.closest('.line').dataset.line), 1);
      renderEntry();
      content.querySelector('[data-action="add-line"]').focus();
    }
    if (action === 'edit-class' || action === 'edit-item') {
      const group = action === 'edit-class' ? data.classes.find(row => row.id === id) : undefined;
      const item = action === 'edit-item' ? data.items.find(row => row.id === id) : undefined;
      renderAdmin(group, item);
      content.querySelector(`[data-form="${group ? 'classes' : 'items'}"] [name="name"]`).focus();
    }
    if (action === 'cancel-edit') renderAdmin();
    if (action === 'delete-entry' && confirm('Excluir este lançamento e retirar seus pontos da classificação?')) {
      target.disabled = true;
      await api('delete-entry', { id });
      await refresh();
      renderHistory();
      notify('Lançamento excluído. A classificação foi atualizada.');
    }
    if (action === 'logout') {
      await api('logout', {});
      draft = undefined;
      filter = { day: '', group: '' };
      await refresh();
      show('ranking');
    }
  } catch (error) {
    target.disabled = false;
    notify(error.message, true);
  }
});

content.addEventListener('input', event => {
  const target = event.target;
  const line = target.closest('.line');
  if (target.closest('#filters')) {
    if (selectedClass) classDay = target.value;
    else filter[target.name] = target.value;
    document.querySelector('#entry-rows').innerHTML = entryRows();
  }
  if (!target.closest('[data-form="entries"]')) return;
  if (!line) {
    draft[target.name] = target.value;
    return;
  }
  const index = Number(line.dataset.line);
  draft.lines[index][target.name] = target.value;
  if (target.name === 'kind' || target.name === 'item') {
    if (target.name === 'kind') draft.lines[index].item = '';
    renderEntry();
    content.querySelector(`[data-line="${index}"] [name="${target.name}"]`).focus();
    return;
  }
  line.querySelector('[data-preview]').textContent = points(preview(draft.lines[index])) + ' pts';
  updateTotal();
});

content.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const action = form.dataset.form;
  const submit = event.submitter || form.querySelector('button.primary');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const fields = Object.fromEntries(new FormData(form));
    let payload = fields;
    if (action === 'entries') {
      if (draft.lines.some(line => !decimal(line.weight))) throw new Error('Informe um peso positivo em kg para cada item.');
      if (new Set(draft.lines.map(line => line.item)).size !== draft.lines.length)
        throw new Error('Some os pesos na mesma linha quando o item se repetir.');
      payload = { day: fields.day, class_id: fields.group, request_id: draft.requestId,
        lines: draft.lines.map(line => {
          const item = data.items.find(row => row.id === Number(line.item));
          return { item_id: line.item, weight_kg: line.weight, rule: [item.kind, item.unit, item.base, item.points] };
        }) };
    }
    await api(action, payload);
    await refresh();
    if (action === 'entries') {
      draft = newDraft(fields.day, fields.group);
      show('ranking');
      notify('Lançamento salvo. A classificação foi atualizada.');
      return;
    }
    render();
    const confirmations = { classes: 'Turma salva.', items: 'Item salvo.', operators: 'Conta de operador criada.' };
    notify(confirmations[action]);
  } catch (error) {
    notify(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

refresh().then(render).catch(error => notify(error.message, true));

setInterval(async () => {
  if (!data?.user || view !== 'ranking' || document.hidden) return;
  const previous = data;
  try {
    const latest = await api('state');
    if (view !== 'ranking' || data !== previous) return;
    if (!latest.user || latest.entries.length !== data.entries.length ||
        JSON.stringify(latest.classes) !== JSON.stringify(data.classes)) {
      data = latest;
      render();
    }
  } catch (error) {
    notify(error.message, true);
  }
}, 15000);
