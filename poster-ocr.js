const ocrUrl = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/';
const ocrIntegrity = 'sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED';
const pdfUrl = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/';
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const maxSide = 2400;
let enginePromise;

function loadEngine() {
  if (enginePromise) return enginePromise;
  enginePromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = ocrUrl + 'tesseract.min.js';
    script.integrity = ocrIntegrity;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => {
      script.remove();
      reject(new Error('Não foi possível carregar o leitor de cartazes. Tente novamente.'));
    };
    document.head.append(script);
  }).catch(error => {
    enginePromise = undefined;
    throw error;
  });
  return enginePromise;
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

async function* posterPages(file, signal) {
  if (file.type !== 'application/pdf') {
    const source = await createImageBitmap(file);
    try {
      const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
      const canvas = makeCanvas(source.width * scale, source.height * scale);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      yield canvas;
    } finally {
      source.close();
    }
    return;
  }

  const pdfjs = await import(pdfUrl + 'pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfUrl + 'pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 4) throw new Error('Importe um PDF com até 4 páginas por vez.');
    for (let index = 1; index <= pdf.numPages; index += 1) {
      signal.throwIfAborted();
      const page = await pdf.getPage(index);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: maxSide / Math.max(original.width, original.height) });
      const canvas = makeCanvas(viewport.width, viewport.height);
      await page.render({ canvas, viewport }).promise;
      yield canvas;
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}

function bounds(boxes) {
  return boxes.reduce((box, item) => ({
    x0: Math.min(box.x0, item.x0), x1: Math.max(box.x1, item.x1),
    y0: Math.min(box.y0, item.y0), y1: Math.max(box.y1, item.y1)
  }));
}
const centerX = box => (box.x0 + box.x1) / 2;
const centerY = box => (box.y0 + box.y1) / 2;
const height = box => box.y1 - box.y0;
const width = box => box.x1 - box.x0;
export const foldText = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

function readLines(blocks, pageWidth) {
  const lines = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const words = [...line.words].filter(word => word.text.trim()).sort((a, b) => a.bbox.x0 - b.bbox.x0);
        let group = [];
        function addGroup() {
          if (!group.length) return;
          lines.push({
            text: group.map(word => word.text).join(' '),
            box: bounds(group.map(word => word.bbox))
          });
          group = [];
        }
        for (const word of words) {
          const previous = group.at(-1);
          if (previous && word.bbox.x0 - previous.bbox.x1 > Math.max(pageWidth * .034, height(previous.bbox))) {
            addGroup();
          }
          group.push(word);
        }
        addGroup();
      }
    }
  }
  return lines;
}

function readPrice(text) {
  const decimal = /(?:R\s*[$S]\s*)?(?<![\d/])((?:\d{1,3}(?:\.\d{3})+|\d{1,5}))\s*[,\.]\s*(\d{2})(?![\d/])/giu;
  const spaced = /R\s*[$S]\s*(\d{1,5})\s+(\d{2})(?!\d)/iu;
  const matches = [...text.matchAll(decimal)];
  const match = matches.length === 1 ? matches[0] : !matches.length ? spaced.exec(text) : null;
  if (!match) return null;
  const price = Number(match[1].replaceAll('.', '') + '.' + match[2]);
  if (!Number.isFinite(price) || price <= 0 || price > 999999) return null;
  return {
    price,
    before: text.slice(0, match.index),
    after: text.slice(match.index + match[0].length)
  };
}

function mergeSplitPrices(lines, pageWidth) {
  const combined = [];
  const consumed = new Set();
  for (const line of lines) {
    const whole = /^\s*(?:R\s*[$S]\s*(\d{1,5})\s*[,\.]?|(\d{1,5})\s*,)\s*$/iu.exec(line.text);
    if (!whole || consumed.has(line)) continue;
    const cents = lines.find(candidate => candidate !== line && !consumed.has(candidate)
      && /^\d{2}(?:\s*\/?\s*(?:kg|l))?$/iu.test(candidate.text)
      && candidate.box.x0 >= line.box.x1 - width(line.box) * .15
      && candidate.box.x0 <= line.box.x1 + Math.max(pageWidth * .045, height(line.box))
      && Math.abs(centerY(candidate.box) - centerY(line.box)) <= Math.max(height(candidate.box), height(line.box))
      && height(candidate.box) <= height(line.box) * 1.1);
    if (!cents) continue;
    consumed.add(line);
    consumed.add(cents);
    combined.push({ text: 'R$ ' + (whole[1] || whole[2]) + ',' + cents.text, box: bounds([line.box, cents.box]) });
  }
  return [...lines.filter(line => !consumed.has(line)), ...combined];
}

function productLabel(value) {
  const text = value.replace(/^[\s|•:–—*_-]+|[\s|•:–—*_-]+$/gu, '').trim();
  const folded = foldText(text);
  if (text.length > 100 || (text.match(/\p{L}/gu) || []).length < 3) return '';
  if (/^(?:r\$|de |por |a partir|valid|ofertas?\b|promoc|super ofertas?|mercado soder|\d{1,2}\s*[/-]\s*\d|precos?\b|enquanto|somente|consulte|sujeito|todos os produtos|cada|quilo|unidade\b)/iu.test(folded)) return '';
  return text;
}

function categoryFor(name) {
  const text = foldText(name);
  const groups = [
    ['Embutidos', /\b(?:salsichao|salsicha|linguica|presunto|mortadela|salame)\b/],
    ['Aves', /\b(?:frango|coxa dorsal|sobrecoxa|chester|peru)\b/],
    ['Carnes', /\b(?:carne|costela|paleta|chuleta|granito|picanha|suin[oa]|bovin[oa])\b/],
    ['Hortifruti', /\b(?:batata|banana|maca|tomate|cebola|cenoura|alface|laranja|uva|mamao)\b/],
    ['Limpeza', /\b(?:amaciante|detergente|desinfetante|sabao|agua sanitaria)\b/],
    ['Bebidas', /\b(?:refrigerante|cerveja|suco|vinho)\b/],
    ['Mercearia', /\b(?:arroz|feijao|farinha|macarrao|acucar|cafe|azeite)\b/],
    ['Laticínios', /\b(?:leite|queijo|iogurte|manteiga)\b/]
  ];
  return groups.find(([, pattern]) => pattern.test(text))?.[0] ?? 'Geral';
}

function priceUnit(value) {
  const text = foldText(value);
  if (/^(?:kg|quilo)\b|(?:\/|\bpor\s+)(?:\s*kg\b|\s*quilo\b)/u.test(text)) return 'kg';
  if (/^(?:litro|l)\b|(?:\/|\bpor\s+)(?:\s*l\b|\s*litro\b)/u.test(text)) return 'L';
  return 'unid.';
}

export function extractOffers(blocks, pageWidth, pageHeight) {
  const lines = mergeSplitPrices(readLines(blocks, pageWidth), pageWidth);
  const textBoxes = lines.map(line => line.box);
  const labels = [];
  const prices = [];
  for (const line of lines) {
    const parsed = readPrice(line.text);
    if (parsed) {
      if (/\b(?:era|economize|desconto|anterior)\b/iu.test(parsed.before)) continue;
      const name = productLabel(parsed.before);
      let box = line.box;
      if (name) {
        box = { ...box, x0: box.x0 + width(box) * (parsed.before.length / line.text.length) };
      }
      prices.push({ ...parsed, box, name, line });
    } else {
      const name = productLabel(line.text);
      if (name) labels.push({ name, box: line.box });
    }
  }
  prices.sort((a, b) => centerY(a.box) - centerY(b.box) || a.box.x0 - b.box.x0);
  const claimed = new Set();
  return prices.map(anchor => {
    const priceBox = anchor.box;
    const sameRow = prices.filter(other => Math.abs(centerY(other.box) - centerY(priceBox))
      <= Math.max(pageHeight * .033, height(priceBox) * .75));
    const columns = sameRow.filter(other => other !== anchor)
      .map(other => centerX(other.box))
      .filter(x => Math.abs(x - centerX(priceBox)) > pageWidth * .12)
      .sort((a, b) => a - b);
    const center = centerX(priceBox);
    const left = columns.filter(x => x < center).at(-1) ?? -center;
    const right = columns.find(x => x > center) ?? 2 * pageWidth - center;
    const cellLeft = (Math.max(left, -center) + center) / 2;
    const cellRight = (Math.min(right, 2 * pageWidth - center) + center) / 2;
    const previous = prices.filter(other => !sameRow.includes(other) && other.box.y1 <= priceBox.y0
      && centerX(other.box) >= cellLeft && centerX(other.box) <= cellRight).at(-1);
    const top = previous?.box.y1 ?? Math.max(0, priceBox.y0 - pageHeight * .52);
    const bottom = Math.min(pageHeight, priceBox.y1 + pageHeight * .052);
    const candidates = labels.filter(label => !claimed.has(label) && label.box.y0 >= top
      && label.box.y1 <= bottom && centerX(label.box) >= cellLeft && centerX(label.box) <= cellRight);
    const distance = label => Math.abs(label.box.y1 - priceBox.y0)
      + Math.abs(centerX(label.box) - center) * .58 + (label.box.y0 > priceBox.y0 ? pageHeight * .045 : 0);
    const label = anchor.name ? { name: anchor.name, box: anchor.line.box }
      : candidates.sort((a, b) => distance(a) - distance(b))[0];
    if (label) claimed.add(label);
    const name = label?.name ?? '';
    const unitLine = lines.find(line => /^(?:\/?\s*(?:kg|quilo|litro|un\.?|unid\.?))$/iu.test(line.text)
      && Math.abs(centerY(line.box) - centerY(priceBox)) < height(priceBox) * 2.4
      && Math.abs(centerX(line.box) - center) < Math.max(width(priceBox), pageWidth * .08));
    const unit = priceUnit(anchor.after + (unitLine ? ' /' + unitLine.text.replace(/^\//, '') : ''));
    const leftEdge = cellLeft + pageWidth * .014;
    const rightEdge = cellRight - pageWidth * .014;
    const above = { x0: leftEdge, x1: rightEdge, y0: top, y1: (label?.box.y0 ?? priceBox.y0) - 4 };
    const middle = { x0: leftEdge, x1: rightEdge, y0: (label?.box.y1 ?? top) + 4, y1: priceBox.y0 - 4 };
    return {
      name, price: anchor.price, unit, category: categoryFor(name),
      regions: [middle, above], textBoxes
    };
  });
}

const months = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function isoDate(day, month, year) {
  const value = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  const date = new Date(value + 'T00:00:00Z');
  return /^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(+date)
    && date.toISOString().slice(0, 10) === value ? value : '';
}

export function extractPeriod(value) {
  const text = foldText(value).replace(/\s+/g, ' ');
  const complete = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(?:a|ate|[-–])\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u.exec(text);
  const shared = /\b(\d{1,2})\s*(?:a|ate|[-–])\s*(\d{1,2})(?:\s*\/\s*(\d{1,2})\s*\/\s*|\s+de\s+([a-z]+)\s+de\s+)(\d{4})\b/u.exec(text);
  if (!complete && !shared) return null;
  const month = shared && (shared[3] || months.indexOf(shared[4]) + 1);
  const start = complete ? isoDate(complete[1], complete[2], complete[3]) : isoDate(shared[1], month, shared[5]);
  const end = complete ? isoDate(complete[4], complete[5], complete[6]) : isoDate(shared[2], month, shared[5]);
  return start && end && end >= start ? { start, end } : null;
}

function contentCrop(canvas, box, textBoxes) {
  if (width(box) < 32 || height(box) < 32) return null;
  const nearbyText = textBoxes.filter(text => text.x0 < box.x1 && text.x1 > box.x0
    && text.y0 < box.y1 && text.y1 > box.y0);
  const sample = makeCanvas(80, 80);
  const context = sample.getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, box.x0, box.y0, width(box), height(box), 0, 0, 80, 80);
  const { data } = context.getImageData(0, 0, 80, 80);
  const color = (x, y) => {
    const index = (y * 80 + x) * 4;
    return [data[index], data[index + 1], data[index + 2]];
  };
  const background = [color(3, 3), color(76, 3), color(3, 76), color(76, 76)];
  const columns = new Uint16Array(80);
  const rows = new Uint16Array(80);
  for (let y = 4; y < 76; y += 1) {
    for (let x = 4; x < 76; x += 1) {
      const [r, g, b] = color(x, y);
      const px = box.x0 + x / 80 * width(box);
      const py = box.y0 + y / 80 * height(box);
      if (nearbyText.some(text => px >= text.x0 && px <= text.x1 && py >= text.y0 && py <= text.y1)) continue;
      if (background.every(([br, bg, bb]) => Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb) > 75)) {
        columns[x] += 1;
        rows[y] += 1;
      }
    }
  }
  const occupied = rows.reduce((total, count) => total + count, 0);
  if (occupied < 160) return null;
  const first = runs => Math.max(0, runs.findIndex(count => count >= 4) - 4);
  const last = runs => Math.min(80, runs.findLastIndex(count => count >= 4) + 5);
  const x0 = first(columns);
  const x1 = last(columns);
  const y0 = first(rows);
  const y1 = last(rows);
  if (x1 - x0 < 12 || y1 - y0 < 12) return null;
  const crop = {
    x0: box.x0 + x0 / 80 * width(box), x1: box.x0 + x1 / 80 * width(box),
    y0: box.y0 + y0 / 80 * height(box), y1: box.y0 + y1 / 80 * height(box)
  };
  return { crop, score: occupied / 6400 * Math.min(width(crop), height(crop)) };
}

export function cropPhoto(canvas, box) {
  if (width(box) < 12 || height(box) < 12) return '';
  const scale = Math.min(1, 340 / Math.max(width(box), height(box)));
  const output = makeCanvas(width(box) * scale, height(box) * scale);
  output.getContext('2d').drawImage(canvas, box.x0, box.y0, width(box), height(box), 0, 0, output.width, output.height);
  const webp = output.toDataURL('image/webp', .72);
  return webp.startsWith('data:image/webp;') ? webp : output.toDataURL('image/jpeg', .65);
}

function recognize(worker, canvas, signal, output = { blocks: true }) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.recognize(canvas, {}, output).then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readMarginPeriod(worker, canvas, signal) {
  const strip = makeCanvas(canvas.width, canvas.height * .14);
  const context = strip.getContext('2d');
  for (const top of [0, canvas.height - strip.height]) {
    signal.throwIfAborted();
    context.drawImage(canvas, 0, top, canvas.width, strip.height, 0, 0, strip.width, strip.height);
    const { data } = await recognize(worker, strip, signal, { text: true });
    const period = extractPeriod(data.text);
    if (period) return period;
  }
  return null;
}

export async function readPoster(file, signal, onProgress) {
  if (!imageTypes.includes(file.type) && file.type !== 'application/pdf') {
    throw new Error('Escolha um cartaz em JPG, PNG, WebP ou PDF.');
  }
  if (file.size > 20_000_000) throw new Error('Escolha um arquivo com até 20 MB.');
  const Tesseract = await loadEngine();
  signal.throwIfAborted();
  const worker = await Tesseract.createWorker('por', 1, {
    workerPath: ocrUrl + 'worker.min.js',
    corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/por@1.0.0/4.0.0_best_int',
    logger: message => {
      if (message.status === 'recognizing text' && !signal.aborted) onProgress(message.progress);
    }
  });
  const terminate = () => { void worker.terminate(); };
  signal.addEventListener('abort', terminate, { once: true });
  try {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT });
    const rows = [];
    const pages = [];
    let period = null;
    let conflictingPeriod = false;
    for await (const canvas of posterPages(file, signal)) {
      signal.throwIfAborted();
      pages.push(canvas);
      const { data } = await recognize(worker, canvas, signal);
      signal.throwIfAborted();
      const foundPeriod = extractPeriod(data.text) ?? await readMarginPeriod(worker, canvas, signal);
      if (foundPeriod && period && (foundPeriod.start !== period.start || foundPeriod.end !== period.end)) conflictingPeriod = true;
      if (!period && foundPeriod) period = foundPeriod;
      for (const row of extractOffers(data.blocks, canvas.width, canvas.height)) {
        const crop = row.regions.map(region => contentCrop(canvas, region, row.textBoxes)).filter(Boolean)
          .sort((a, b) => b.score - a.score)[0]?.crop;
        const image = crop ? cropPhoto(canvas, crop) : '';
        const { name, unit, price, category } = row;
        rows.push({ name, unit, price, category, canvas, crop, image });
        if (rows.length === 80) break;
      }
      if (rows.length === 80) break;
    }
    return { rows, pages, period: conflictingPeriod ? null : period };
  } finally {
    signal.removeEventListener('abort', terminate);
    if (!signal.aborted) await worker.terminate();
  }
}
