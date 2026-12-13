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
      const longest = Math.max(source.width, source.height);
      const scale = Math.min(2, (longest < 1500 ? 1500 : Math.min(longest, maxSide)) / longest);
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
            box: bounds(group.map(word => word.bbox)),
            words: group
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
  const decimal = /(?:R\s*[$S§]\s*)?(?<![\d/])((?:\d{1,3}(?:\.\d{3})+|\d{1,5}))\s*[,\.]\s*(\d{2})(?![\d/])/giu;
  const spaced = /R\s*[$S§]\s*(\d{1,5})\s+(\d{2})(?!\d)/iu;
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

function readRaisedCents(line) {
  const index = line.words?.findIndex((word, index) => {
    const next = line.words[index + 1];
    return next && /^\d{1,5}$/.test(word.text) && /^\d{2}$/.test(next.text)
      && height(next.bbox) < height(word.bbox) * .79
      && next.bbox.y1 < word.bbox.y1 - height(word.bbox) * .12;
  });
  if (index === undefined || index < 0) return '';
  const words = line.words.map(word => word.text);
  words.splice(index, 2, words[index] + ',' + words[index + 1]);
  return words.join(' ');
}

function mergeSplitPrices(lines, pageWidth) {
  const combined = [];
  const consumed = new Set();
  for (const line of lines) {
    if (consumed.has(line)) continue;
    const raisedPrice = !readPrice(line.text) && readRaisedCents(line);
    if (raisedPrice) {
      combined.push({ ...line, text: raisedPrice });
      consumed.add(line);
      continue;
    }
    const whole = /^\s*(R\s*[$S§]\s*)?(\d{1,5})\s*([,\.]?)\s*$/iu.exec(line.text);
    if (!whole) continue;
    const hasCurrency = Boolean(whole[1] || whole[3]) || lines.some(marker =>
      /^R\s*[$S§]$/iu.test(marker.text) && marker.box.x1 <= line.box.x0
      && line.box.x0 - marker.box.x1 <= height(line.box)
      && Math.abs(centerY(marker.box) - centerY(line.box)) <= height(line.box));
    const cents = lines.filter(candidate => candidate !== line && !consumed.has(candidate)
      && /^\d{2}(?:\s*\/?\s*(?:kg|l))?$/iu.test(candidate.text)
      && candidate.box.x0 >= line.box.x1 - width(line.box) * .15
      && candidate.box.x0 <= line.box.x1 + Math.max(pageWidth * .045, height(line.box))
      && Math.abs(centerY(candidate.box) - centerY(line.box)) <= Math.max(height(candidate.box), height(line.box))
      && (hasCurrency ? height(candidate.box) <= height(line.box) * 1.1
        : height(candidate.box) < height(line.box) * .79
          && candidate.box.y1 < line.box.y1 - height(line.box) * .12))
      .sort((a, b) => a.box.x0 - b.box.x0)[0];
    if (!cents) continue;
    consumed.add(line);
    consumed.add(cents);
    combined.push({ text: 'R$ ' + whole[2] + ',' + cents.text, box: bounds([line.box, cents.box]) });
  }
  return [...lines.filter(line => !consumed.has(line)), ...combined];
}

function productLabel(value) {
  const text = value.replace(/^[\s|•:–—*_-]+|[\s|•:–—*_-]+$/gu, '').trim();
  const folded = foldText(text);
  if (text.length > 100 || (text.match(/\p{L}/gu) || []).length < 3) return '';
  if (text.length <= 4 && /\p{Ll}\p{Lu}/u.test(text)) return '';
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
    const top = previous?.box.y1 ?? Math.max(0, priceBox.y0 - pageHeight * .60);
    const bottom = Math.min(pageHeight, priceBox.y1 + pageHeight * .052);
    const candidates = labels.filter(label => !claimed.has(label) && label.box.y0 >= top
      && label.box.y1 <= bottom && centerX(label.box) >= cellLeft && centerX(label.box) <= cellRight);
    const distance = label => Math.abs(label.box.y1 - priceBox.y0)
      + Math.abs(centerX(label.box) - center) * .58
      + (label.box.y0 > priceBox.y0 ? pageHeight * .045 : 0)
      + (categoryFor(label.name) === 'Geral' ? pageHeight * .38 : 0);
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

function boostContrast(canvas) {
  const output = makeCanvas(canvas.width, canvas.height);
  const context = output.getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, 0, 0);
  const image = context.getImageData(0, 0, output.width, output.height);
  const histogram = new Uint32Array(256);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const light = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    data[i] = light;
    histogram[light] += 1;
  }
  const limit = output.width * output.height * .05;
  let low = 0;
  let high = 255;
  for (let count = histogram[low]; count < limit && low < 254; count += histogram[++low]) {}
  for (let count = histogram[high]; count < limit && high > 1; count += histogram[--high]) {}
  const span = Math.max(32, high - low);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = (data[i] - low) * 255 / span;
  }
  context.putImageData(image, 0, 0);
  return output;
}

async function recoverPrintedPrices(worker, canvas, blocks, signal, psm) {
  const lines = readLines(blocks, canvas.width);
  const fragments = lines.flatMap(line => {
    const cents = /^(\d{2})(?:\s*\/?\s*(kg|l|un\.?))?$/iu.exec(line.text);
    if (!cents) return [];
    const box = line.box;
    const unit = cents[2] || lines.find(candidate => /^(?:kg|l|un\.?)$/iu.test(candidate.text)
      && candidate.box.y0 >= box.y0 && candidate.box.y0 - box.y1 < height(box) * 1.4
      && Math.abs(centerX(candidate.box) - centerX(box)) < width(box))?.text;
    return unit ? [{ cents: cents[1], unit, box }] : [];
  }).slice(0, 12);
  if (!fragments.length) return [];
  await worker.setParameters({ tessedit_pageseg_mode: psm.SINGLE_WORD, tessedit_char_whitelist: '0123456789' });
  const recovered = [];
  try {
    for (const { box, cents, unit } of fragments) {
      signal.throwIfAborted();
      const x0 = Math.max(0, box.x0 - width(box) * 2);
      const x1 = Math.max(x0 + 1, box.x0 - 2);
      const y0 = Math.max(0, box.y0 - height(box) * .55);
      const y1 = Math.min(canvas.height, box.y1 + height(box) * 1.8);
      const scale = Math.min(2, 440 / Math.max(x1 - x0, y1 - y0));
      const section = makeCanvas((x1 - x0) * scale, (y1 - y0) * scale);
      section.getContext('2d').drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, section.width, section.height);
      const { data } = await recognize(worker, section, signal, { text: true });
      const whole = data.text.trim();
      if (/^\d{1,4}$/.test(whole) && data.confidence >= 55) {
        recovered.push({ words: [{ text: 'R$ ' + whole + ',' + cents + ' /' + unit, bbox: { x0, y0: box.y0, x1: box.x1, y1: box.y1 } }] });
      }
    }
  } finally {
    if (!signal.aborted) await worker.setParameters({ tessedit_char_whitelist: '' });
  }
  if (!recovered.length) return [];
  const offers = extractOffers([...blocks, { paragraphs: [{ lines: recovered }] }], canvas.width, canvas.height);
  return offers.filter(offer => offer.name);
}

function recoverProductNames(blocks, canvas) {
  const lines = readLines(blocks, canvas.width);
  const names = lines.flatMap(line => {
    const name = productLabel(line.text);
    const category = categoryFor(name);
    return name && category !== 'Geral' ? [{ name, category, box: line.box }] : [];
  });
  return names.filter((item, index) =>
    names.findIndex(other => foldText(other.name) === foldText(item.name)) === index
  ).slice(0, 24).map(item => {
    const center = centerX(item.box);
    const row = names.filter(other => other !== item && Math.abs(centerY(other.box) - centerY(item.box))
      < Math.max(height(item.box), height(other.box)));
    const left = Math.max(-center, ...row.map(other => centerX(other.box)).filter(x => x < center));
    const right = Math.min(2 * canvas.width - center, ...row.map(other => centerX(other.box)).filter(x => x > center));
    const x0 = (center + left) / 2 + canvas.width * .015;
    const x1 = (center + right) / 2 - canvas.width * .015;
    const neighboring = names.filter(other => centerX(other.box) >= x0 && centerX(other.box) <= x1);
    const next = Math.min(canvas.height, ...neighboring.filter(other => other.box.y0 > item.box.y1).map(other => other.box.y0));
    const previous = Math.max(0, ...neighboring.filter(other => other.box.y1 < item.box.y0).map(other => other.box.y1));
    const margin = canvas.height * .31;
    return {
      name: item.name, category: item.category, price: null, unit: 'unid.',
      regions: [
        { x0, x1, y0: item.box.y1 + 4, y1: Math.min(next, item.box.y1 + margin) },
        { x0, x1, y0: Math.max(previous, item.box.y0 - margin), y1: item.box.y0 - 4 }
      ],
      textBoxes: lines.map(line => line.box)
    };
  });
}

async function scanOffers(worker, canvas, signal, psm) {
  await worker.setParameters({ tessedit_pageseg_mode: psm.SPARSE_TEXT });
  const original = await recognize(worker, canvas, signal);
  const first = extractOffers(original.data.blocks, canvas.width, canvas.height);
  let period = extractPeriod(original.data.text);
  if (first.length < 3 || !first.some(offer => offer.name)) {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: psm.AUTO });
    const contrasted = await recognize(worker, boostContrast(canvas), signal);
    period ??= extractPeriod(contrasted.data.text);
    const retry = extractOffers(contrasted.data.blocks, canvas.width, canvas.height);
    const score = offers => offers.reduce((total, offer) => total + (offer.name ? 3 : 1), 0);
    if (score(retry) > score(first)) return { offers: retry, period };
    if (!first.length) {
      const recovered = await recoverPrintedPrices(worker, canvas, original.data.blocks ?? [], signal, psm);
      if (recovered.length) return { offers: recovered, period };
      const fromOriginal = recoverProductNames(original.data.blocks, canvas);
      const fromContrast = recoverProductNames(contrasted.data.blocks, canvas);
      return { offers: fromOriginal.length >= fromContrast.length ? fromOriginal : fromContrast, period };
    }
  }
  return { offers: first, period };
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
    const rows = [];
    const pages = [];
    let period = null;
    let conflictingPeriod = false;
    for await (const canvas of posterPages(file, signal)) {
      signal.throwIfAborted();
      pages.push(canvas);
      const result = await scanOffers(worker, canvas, signal, Tesseract.PSM);
      signal.throwIfAborted();
      if (!result.period) await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT });
      const foundPeriod = result.period ?? await readMarginPeriod(worker, canvas, signal);
      if (foundPeriod && period && (foundPeriod.start !== period.start || foundPeriod.end !== period.end)) conflictingPeriod = true;
      if (!period && foundPeriod) period = foundPeriod;
      for (const row of result.offers) {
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
