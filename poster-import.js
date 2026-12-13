import { cropPhoto, readPoster } from './poster-ocr.js?v=2';

const controls = ['name', 'price', 'unit', 'category'];
const labels = {
  name: ['Produto', 100],
  price: ['Preço em R$', 12],
  unit: ['Unidade', 25],
  category: ['Categoria', 60]
};

function button(text, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = text;
  element.addEventListener('click', action);
  return element;
}

function priceValue(value) {
  const input = value.trim();
  if (!/^(?:\d{1,6}(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2})$/.test(input)) return NaN;
  return Number(input.includes(',') ? input.replaceAll('.', '').replace(',', '.') : input);
}

export function setupPosterImport(dialog, applyOffers) {
  const part = id => dialog.querySelector('#poster-' + id);
  const close = part('close');
  const file = part('file');
  const retry = part('retry');
  const list = part('items');
  const status = part('status');
  const checkout = part('apply');
  const periodChoice = part('period');
  const periodLabel = part('period-label');
  const add = part('add');
  const cropPanel = part('crop');
  const surface = part('crop-surface');
  const outline = part('crop-outline');
  const cropInstructions = part('crop-help');
  const saveCrop = part('crop-save');
  let run;
  let period;
  let pages = [];
  let rows = [];
  let editing;
  let start;
  let selection;
  let pointerId;

  function setStatus(message) {
    status.textContent = message;
  }

  function clearCrop() {
    cropPanel.hidden = true;
    const old = surface.querySelector('canvas');
    if (old) old.remove();
    editing = start = selection = pointerId = undefined;
  }

  function clearReview() {
    rows = [];
    pages = [];
    period = undefined;
    clearCrop();
    list.replaceChildren();
    periodChoice.checked = false;
    periodLabel.hidden = true;
    checkout.disabled = true;
    add.disabled = true;
  }

  function updateApply() {
    checkout.disabled = !rows.some(row => row.active.checked);
  }

  function showOutline() {
    outline.hidden = !selection;
    saveCrop.disabled = !selection || selection.x1 - selection.x0 < 12 || selection.y1 - selection.y0 < 12;
    if (!selection) return;
    const canvas = editing.data.canvas;
    Object.assign(outline.style, {
      left: selection.x0 / canvas.width * 100 + '%',
      top: selection.y0 / canvas.height * 100 + '%',
      width: (selection.x1 - selection.x0) / canvas.width * 100 + '%',
      height: (selection.y1 - selection.y0) / canvas.height * 100 + '%'
    });
  }

  function startCrop(row) {
    clearCrop();
    editing = row;
    selection = row.data.crop;
    surface.prepend(row.data.canvas);
    cropPanel.hidden = false;
    showOutline();
    cropInstructions.focus({ preventScroll: true });
    cropPanel.scrollIntoView({ block: 'nearest' });
  }

  function point(event) {
    const { left, top, width, height } = surface.getBoundingClientRect();
    const canvas = editing.data.canvas;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - left) / width)) * canvas.width,
      y: Math.min(1, Math.max(0, (event.clientY - top) / height)) * canvas.height
    };
  }

  surface.addEventListener('pointerdown', event => {
    if (!editing || event.button !== 0 || pointerId !== undefined) return;
    surface.setPointerCapture(event.pointerId);
    pointerId = event.pointerId;
    start = point(event);
    selection = undefined;
    showOutline();
  });
  function drag(event) {
    if (!start || event.pointerId !== pointerId) return;
    const finish = point(event);
    selection = {
      x0: Math.min(start.x, finish.x), x1: Math.max(start.x, finish.x),
      y0: Math.min(start.y, finish.y), y1: Math.max(start.y, finish.y)
    };
    showOutline();
  }
  surface.addEventListener('pointermove', drag);
  surface.addEventListener('pointerup', event => {
    drag(event);
    if (event.pointerId === pointerId) start = pointerId = undefined;
  });
  surface.addEventListener('pointercancel', event => {
    if (event.pointerId !== pointerId) return;
    start = pointerId = selection = undefined;
    showOutline();
  });
  part('crop-cancel').addEventListener('click', () => {
    const row = editing;
    clearCrop();
    row?.adjust.focus();
  });
  saveCrop.addEventListener('click', () => {
    const row = editing;
    if (!row || !selection) return;
    const image = cropPhoto(row.data.canvas, selection);
    if (!image) return;
    row.data.crop = selection;
    row.data.image = image;
    row.refresh();
    clearCrop();
    row.adjust.focus();
  });

  function addReviewRow(data) {
    const fieldset = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = 'Item ' + (rows.length + 1);
    const active = document.createElement('input');
    active.type = 'checkbox';
    active.checked = Boolean(data.name && data.price);
    active.addEventListener('change', updateApply);
    const include = document.createElement('label');
    include.className = 'poster-check';
    include.append(active, ' Adicionar este item');
    const grid = document.createElement('div');
    grid.className = 'editor-grid';
    const fields = {};
    for (const key of controls) {
      const [caption, limit] = labels[key];
      const label = document.createElement('label');
      label.textContent = caption;
      const input = document.createElement('input');
      input.maxLength = limit;
      input.value = key === 'price' && data.price ? data.price.toFixed(2).replace('.', ',') : data[key] || '';
      if (key === 'price') input.inputMode = 'decimal';
      if (key === 'category') input.setAttribute('list', 'offer-categories');
      input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
      fields[key] = input;
      label.append(input);
      grid.append(label);
    }

    const preview = document.createElement('img');
    preview.className = 'poster-thumbnail';
    preview.alt = 'Foto recortada do produto';
    const row = { data, fields, active };
    const adjust = button('Recortar foto no cartaz', () => startCrop(row));
    const remove = button('Remover foto', () => {
      data.image = '';
      data.crop = undefined;
      row.refresh();
    });
    row.adjust = adjust;
    row.refresh = () => {
      preview.hidden = remove.hidden = !data.image;
      if (data.image) preview.src = data.image;
      else preview.removeAttribute('src');
    };
    row.refresh();
    const actions = document.createElement('div');
    actions.className = 'editor-actions';
    actions.append(preview, adjust, remove);
    fieldset.append(legend, include, grid, actions);
    list.append(fieldset);
    rows.push(row);
    return row;
  }

  add.addEventListener('click', () => {
    if (!pages.length || rows.length >= 80) return;
    const row = addReviewRow({ canvas: pages[0], unit: 'unid.', category: 'Geral' });
    row.active.checked = true;
    updateApply();
    add.disabled = rows.length >= 80;
    row.fields.name.focus();
  });

  async function importSelected() {
    const selected = file.files[0];
    if (!selected) return;
    run?.abort();
    clearReview();
    const attempt = new AbortController();
    run = attempt;
    file.disabled = true;
    retry.hidden = true;
    setStatus('Preparando o leitor de cartazes…');
    const timer = setTimeout(() => {
      if (run !== attempt) return;
      run = undefined;
      attempt.abort();
      file.disabled = false;
      retry.hidden = false;
      setStatus('A leitura demorou demais. Tente um cartaz menor ou uma página por vez.');
    }, 120000);
    try {
      const result = await readPoster(selected, attempt.signal, progress => {
        if (run === attempt) setStatus('Lendo o cartaz… ' + Math.round(progress * 100) + '%');
      });
      if (run !== attempt || !dialog.open) return;
      pages = result.pages;
      period = result.period;
      if (period) {
        const display = value => value.split('-').reverse().join('/');
        part('period-dates').textContent = display(period.start) + ' a ' + display(period.end);
        periodLabel.hidden = false;
      }
      result.rows.forEach(addReviewRow);
      updateApply();
      add.disabled = rows.length >= 80;
      const ready = rows.filter(row => row.active.checked).length;
      if (ready) {
        setStatus(ready + ' itens prontos para revisar. Confira os dados e adicione os selecionados de uma vez.');
      } else if (rows.length) {
        setStatus('Encontrei produtos, mas faltam dados para adicionar. Complete os campos em branco e marque os itens.');
      } else {
        setStatus('Não encontrei produtos legíveis no cartaz. Tente uma versão mais nítida ou adicione uma linha.');
      }
    } catch (error) {
      if (run === attempt) {
        const message = error.message || '';
        setStatus(message.startsWith('Escolha') || message.startsWith('Importe') || message.startsWith('Não foi possível')
          ? message : 'Não foi possível ler o cartaz. Tente uma imagem mais nítida ou um PDF sem senha.');
      }
    } finally {
      clearTimeout(timer);
      if (run === attempt) {
        run = undefined;
        file.disabled = false;
        retry.hidden = rows.length > 0;
      }
    }
  }
  file.addEventListener('change', importSelected);
  retry.addEventListener('click', importSelected);

  function cleanup() {
    run?.abort();
    run = undefined;
    file.disabled = false;
    file.value = '';
    retry.hidden = true;
    clearReview();
    setStatus('');
  }

  close.addEventListener('click', () => {
    cleanup();
    dialog.close();
  });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    cleanup();
    dialog.close();
  });
  checkout.addEventListener('click', () => {
    const selected = [];
    for (const row of rows.filter(row => row.active.checked)) {
      const { name, unit, category, price } = row.fields;
      const amount = priceValue(price.value);
      const invalid = [name, unit, category].find(field => !field.value.trim())
        || (!Number.isFinite(amount) || amount <= 0 || amount > 999999 ? price : null);
      if (invalid) {
        invalid.setAttribute('aria-invalid', 'true');
        invalid.focus();
        setStatus('Confira os campos e o preço dos itens marcados.');
        return;
      }
      selected.push({
        name: name.value.trim(), price: amount, category: category.value.trim(),
        unit: unit.value.trim(), desc: '', img: row.data.image || ''
      });
    }
    if (!selected.length) return;
    const error = applyOffers(selected, periodChoice.checked ? period : null);
    if (error) {
      setStatus(error);
      return;
    }
    cleanup();
    dialog.close();
  });

  return {
    open() {
      cleanup();
      dialog.showModal();
    },
    close() {
      cleanup();
      if (dialog.open) dialog.close();
    }
  };
}
