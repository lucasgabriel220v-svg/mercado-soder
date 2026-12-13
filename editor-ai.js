const byId = id => document.getElementById(id);
const editor = byId('storefront-editor');
const dialog = byId('editor-ai');
const target = byId('editor-ai-target');
const instructions = byId('editor-ai-instructions');
const draft = byId('editor-ai-draft');
const status = byId('editor-ai-status');
const generate = byId('editor-ai-generate');
const apply = byId('editor-ai-apply');
const englishText = [{ type: 'text', languages: ['en'] }];
const promptOptions = { expectedInputs: englishText, expectedOutputs: englishText };
const toEnglishOptions = { sourceLanguage: 'pt', targetLanguage: 'en' };
const toPortugueseOptions = { sourceLanguage: 'en', targetLanguage: 'pt' };
let targets = [];
let attempt;
let ready = false;
let reviewed = false;
let screenVersion = 0;

function updateButtons() {
  generate.disabled = !ready || !targets.length || Boolean(attempt);
  apply.disabled = !reviewed || !draft.value.trim() || Boolean(attempt);
}

function clearDraft() {
  draft.value = '';
  reviewed = false;
  updateButtons();
}

function collectTargets() {
  const store = byId('store-name').value.trim();
  const products = [...byId('editor-products').children];
  const readText = field => field?.value.trim() ?? '';
  const storeCopy = byId('editor-copy').querySelector('[name="sectionText"]');
  const options = storeCopy ? [{
    input: storeCopy,
    label: 'Chamada das ofertas da loja',
    context: () => ({
      loja: store,
      produtos: products.map(card => readText(card.querySelector('[name="name"]'))).filter(Boolean).slice(0, 8)
    })
  }] : [];
  for (const card of products) {
    const name = readText(card.querySelector('[name="name"]'));
    const input = card.querySelector('[name="desc"]');
    if (!name || !input) continue;
    options.push({
      input,
      label: 'Descrição de ' + name,
      context: () => ({
        produto: name,
        categoria: readText(card.querySelector('[name="category"]')),
        unidade: readText(card.querySelector('[name="unit"]'))
      })
    });
  }
  return options;
}

byId('open-editor-ai').addEventListener('click', async () => {
  if (editor.hidden || dialog.open) return;
  const version = ++screenVersion;
  ready = false;
  targets = collectTargets();
  target.replaceChildren(...targets.map(({ label }, index) => new Option(label, index)));
  instructions.value = '';
  clearDraft();
  status.textContent = 'Verificando a IA do navegador…';
  dialog.showModal();
  if (!targets.length) {
    status.textContent = 'Selecione uma aba de loja no editor antes de usar o assistente.';
    return;
  }
  try {
    if (!globalThis.LanguageModel || !globalThis.Translator) throw new Error('unsupported');
    const checks = await Promise.all([
      LanguageModel.availability(promptOptions),
      Translator.availability(toEnglishOptions),
      Translator.availability(toPortugueseOptions)
    ]);
    if (!dialog.open || version !== screenVersion) return;
    ready = checks.every(value => value !== 'unavailable');
    status.textContent = !ready ? 'A IA local não está disponível neste navegador ou dispositivo.'
      : checks.every(value => value === 'available')
        ? 'A sugestão fica no rascunho até você publicar.'
        : 'O primeiro uso pode baixar os modelos de IA no navegador.';
  } catch {
    if (version === screenVersion) status.textContent = 'A IA local não está disponível neste navegador ou dispositivo.';
  }
  updateButtons();
});

target.addEventListener('change', clearDraft);
draft.addEventListener('input', updateButtons);
byId('editor-ai-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  screenVersion += 1;
  attempt?.abort();
  targets = [];
});

generate.addEventListener('click', async () => {
  const selected = targets[Number(target.value)];
  if (!selected || attempt || !ready) return;
  const controller = new AbortController();
  const version = screenVersion;
  attempt = controller;
  const { signal } = controller;
  const models = [];
  clearDraft();
  status.textContent = 'Preparando a IA local…';
  const monitor = download => download.addEventListener('downloadprogress', event => {
    if (!signal.aborted) status.textContent = 'Baixando um modelo local… ' + Math.round(event.loaded * 100) + '%';
  });
  const register = async promise => {
    const model = await promise;
    if (signal.aborted) model.destroy();
    else models.push(model);
    signal.throwIfAborted();
    return model;
  };
  try {
    const [writer, toEnglish, toPortuguese] = await Promise.all([
      register(LanguageModel.create({ ...promptOptions, monitor, signal })),
      register(Translator.create({ ...toEnglishOptions, monitor, signal })),
      register(Translator.create({ ...toPortugueseOptions, monitor, signal }))
    ]);
    status.textContent = 'Escrevendo a sugestão…';
    const facts = await toEnglish.translate(JSON.stringify(selected.context()), { signal });
    const guidance = instructions.value.trim() ? await toEnglish.translate(instructions.value.trim(), { signal }) : '';
    const limit = selected.input.maxLength;
    const result = await writer.prompt([
      'Write a single short supermarket offer text in English for later translation into Brazilian Portuguese.',
      'Return only the customer-facing text, without quotes, markdown, or explanations.',
      'Use only verified facts in the context. Never invent a discount, price, origin, quality claim, or availability.',
      'Use no more than ' + Math.floor(limit * .75) + ' characters.',
      'Context: ' + facts,
      'Optional style request: ' + guidance
    ].join('\n'), { signal });
    const translated = (await toPortuguese.translate(result, { signal })).trim().replace(/^["“]|["”]$/g, '');
    signal.throwIfAborted();
    if (!translated) throw new Error('empty');
    draft.value = translated;
    reviewed = true;
    status.textContent = translated.length > limit
      ? 'Encurte a sugestão para até ' + limit + ' caracteres antes de usar.'
      : 'Revise a sugestão. Confira se o texto corresponde à promoção.';
  } catch {
    controller.abort();
    if (dialog.open && version === screenVersion) {
      status.textContent = 'Não foi possível gerar a sugestão. Verifique a disponibilidade da IA e tente novamente.';
    }
  } finally {
    for (const model of models) model.destroy();
    if (attempt === controller) attempt = undefined;
    updateButtons();
  }
});

apply.addEventListener('click', () => {
  const input = targets[Number(target.value)]?.input;
  const text = draft.value.trim();
  if (editor.hidden || !input?.isConnected || !reviewed || !text) return;
  if (text.length > input.maxLength) {
    status.textContent = 'Encurte a sugestão para até ' + input.maxLength + ' caracteres.';
    return;
  }
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  dialog.close();
  byId('editor-status').textContent = 'Sugestão aplicada ao rascunho.';
});
