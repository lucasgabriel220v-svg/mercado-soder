export const promotionLimits = Object.freeze({ name: 100, category: 60, unit: 25, desc: 160 });
export const promotionMaxRows = 30;
export const promotionMaxText = 5000;

export function promotionLines(source) {
  if (typeof source !== 'string' || source.length > promotionMaxText) {
    throw new Error('A lista pode ter até 5.000 caracteres.');
  }
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length || lines.length > promotionMaxRows) throw new Error('Informe de 1 a 30 produtos, um por linha.');
  return lines;
}

function numberFromPrice(value) {
  const amount = value.includes(',')
    ? Number(value.replaceAll('.', '').replace(',', '.'))
    : Number(/^\d{1,3}(?:\.\d{3})+$/.test(value) ? value.replaceAll('.', '') : value);
  return Number.isFinite(amount) && amount >= 0 && amount <= 999999 ? amount : null;
}

function detectPrice(line) {
  const currency = [...line.matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[,.]\d{1,2})?)(?![\d,.])/gi)];
  const candidates = currency.length ? currency : [
    ...line.matchAll(/(?<![\d,.])(\d+(?:[,.]\d{2}))(?![\d,.]|\s*(?:kg|g|ml|l|litros?|unidades?)\b)/gi)
  ];
  const promotional = candidates.filter(match => /\bpor\s*$/i.test(line.slice(0, match.index)));
  const match = promotional.length === 1 ? promotional[0] : candidates.length === 1 ? candidates[0] : null;
  return match ? { amount: numberFromPrice(match[1]), start: match.index, end: match.index + match[0].length } : null;
}

function clean(value, limit) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit).trimEnd() : '';
}

function stripSeparators(value) {
  return value.replace(/^[\s|;:–—-]+|[\s|;:–—-]+$/gu, '');
}

function fallbackName(line, price) {
  if (!price) return stripSeparators(line);
  const before = line.slice(0, price.start)
    .replace(/\s+(?:de\s+(?:R\$\s*)?[\d.,]+\s+)?por\s*$/i, '');
  const after = line.slice(price.end).replace(/^\s*(?:\/|por\s+)(?:kg|quilo|l|litro|unid\.?|unidade)\b/i, '');
  return stripSeparators(before) || stripSeparators(after);
}

export function promotionDraft(lines, suggestions = []) {
  const indexed = new Map();
  for (const suggestion of suggestions) {
    if (Number.isInteger(suggestion?.line) && suggestion.line >= 1 && suggestion.line <= lines.length
      && !indexed.has(suggestion.line)) indexed.set(suggestion.line, suggestion);
  }
  return lines.map((source, index) => {
    const suggestion = indexed.get(index + 1);
    const price = detectPrice(source);
    const after = price ? source.slice(price.end) : '';
    const unit = /^\s*(?:\/\s*|por\s+)?(?:kg|quilo)\b/i.test(after) ? 'kg'
      : /^\s*(?:\/\s*|por\s+)?(?:l|litro)\b/i.test(after) ? 'L' : 'unid.';
    return {
      source,
      name: clean(suggestion?.name || fallbackName(source, price), promotionLimits.name),
      price: price?.amount ?? null,
      unit,
      category: clean(suggestion?.category, promotionLimits.category) || 'Outros',
      desc: clean(suggestion?.desc, promotionLimits.desc)
    };
  });
}
