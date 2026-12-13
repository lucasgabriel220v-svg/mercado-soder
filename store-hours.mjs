export const weekdays = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const maxExceptions = 40;
const zone = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const dateLabel = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric'
});
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateKey = /^\d{4}-\d{2}-\d{2}$/;

function dayAt(date) {
  return new Date(date + 'T00:00:00Z');
}

function validDate(date) {
  const value = dayAt(date);
  return dateKey.test(date) && Number.isFinite(+value) && value.toISOString().slice(0, 10) === date;
}

function validInterval(row) {
  return clock.test(row?.open) && clock.test(row?.close) && row.open !== row.close;
}

function shift(date, days) {
  const value = dayAt(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function intervalFor(schedule, date) {
  const exception = schedule?.exceptions?.find(row => row.date === date);
  if (exception) return { row: validInterval(exception) ? exception : null, special: true, known: true };
  const row = schedule?.weekly?.[dayAt(date).getUTCDay()];
  return { row: validInterval(row) ? row : null, known: schedule?.weekly?.some(validInterval) === true };
}

export function businessHours(schedule, at = new Date()) {
  const parts = Object.fromEntries(zone.formatToParts(at).map(({ type, value }) => [type, value]));
  const date = parts.year + '-' + parts.month + '-' + parts.day;
  const time = parts.hour + ':' + parts.minute;
  const today = intervalFor(schedule, date);
  const yesterday = intervalFor(schedule, shift(date, -1)).row;
  const overnight = yesterday && yesterday.close < yesterday.open;
  if (!today.special && overnight && time < yesterday.close) {
    return { date, state: 'open', until: yesterday.close, special: false };
  }
  const row = today.row;
  if (row && time >= row.open && (row.close < row.open || time < row.close)) {
    const endsTomorrow = row.close < row.open;
    const interrupted = endsTomorrow && intervalFor(schedule, shift(date, 1)).special;
    return { date, state: 'open', until: interrupted ? '00:00' : row.close, tomorrow: endsTomorrow, special: today.special };
  }
  return {
    date, state: today.known ? 'closed' : 'unknown',
    opens: row && time < row.open ? row.open : '', special: today.special === true
  };
}

export function describeHours(status) {
  if (status.state === 'unknown') return '';
  const state = status.state === 'open'
    ? 'Aberto agora · fecha ' + (status.tomorrow ? 'amanhã ' : '') + 'às ' + status.until
    : 'Fechado agora' + (status.opens ? ' · abre às ' + status.opens : '');
  return status.special ? state + ' · horário especial' : state;
}

export function hoursLines(schedule, date) {
  const regular = schedule?.weekly?.some(validInterval)
    ? weekdays.map((name, index) => name + ' · ' + intervalLabel(schedule.weekly[index]))
    : [];
  const special = (schedule?.exceptions ?? []).filter(row => row.date >= date && validDate(row.date))
    .map(row => dateLabel.format(dayAt(row.date)) + ' · ' + intervalLabel(row));
  return { regular, special };
}

function intervalLabel(row) {
  if (!validInterval(row)) return 'Fechado';
  return row.open + '–' + row.close + (row.close < row.open ? ' do dia seguinte' : '');
}

function input(type, value) {
  const field = document.createElement('input');
  field.type = type;
  field.value = value ?? '';
  return field;
}

function labelFor(text, field) {
  const label = document.createElement('label');
  label.append(text, field);
  return label;
}

export function createHoursEditor(weekly, exceptions, add) {
  const rows = weekdays.map(name => {
    const row = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = name;
    const open = input('time');
    const close = input('time');
    row.append(legend, labelFor('Abre', open), labelFor('Fecha', close));
    weekly.append(row);
    return { open, close };
  });

  function specialRow(data = {}) {
    const row = document.createElement('fieldset');
    row.className = 'hours-exception';
    const legend = document.createElement('legend');
    legend.textContent = 'Horário especial';
    const date = input('date', data.date);
    const open = input('time', data.open);
    const close = input('time', data.close);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remover horário';
    remove.addEventListener('click', () => {
      row.remove();
      add.disabled = false;
      add.focus();
    });
    row.append(legend, labelFor('Data', date), labelFor('Abre', open), labelFor('Fecha', close), remove);
    row.read = () => ({ date: date.value, open: open.value, close: close.value });
    return row;
  }

  add.addEventListener('click', () => {
    if (exceptions.children.length >= maxExceptions) return;
    const row = specialRow();
    exceptions.append(row);
    row.querySelector('input').focus();
    if (exceptions.children.length >= maxExceptions) add.disabled = true;
  });

  return {
    load(schedule) {
      rows.forEach(({ open, close }, index) => {
        open.value = schedule?.weekly?.[index]?.open ?? '';
        close.value = schedule?.weekly?.[index]?.close ?? '';
      });
      exceptions.replaceChildren(...(schedule?.exceptions ?? []).slice(0, maxExceptions).map(specialRow));
      add.disabled = exceptions.children.length >= maxExceptions;
    },
    draft() {
      return {
        weekly: rows.map(({ open, close }) => ({ open: open.value, close: close.value })),
        exceptions: [...exceptions.children].map(row => row.read())
      };
    },
    read() {
      const draft = this.draft();
      for (const [index, row] of draft.weekly.entries()) {
        if ((row.open || row.close) && !validInterval(row)) {
          throw new Error('Confira os horários de ' + weekdays[index].toLowerCase() + '.');
        }
      }
      const dates = new Set();
      for (const row of draft.exceptions) {
        if (!validDate(row.date)) throw new Error('Informe a data de cada horário especial.');
        if (dates.has(row.date)) throw new Error('Cadastre um único horário especial por data.');
        if ((row.open || row.close) && !validInterval(row)) throw new Error('Confira a abertura e o fechamento do horário especial.');
        dates.add(row.date);
      }
      const days = draft.weekly.map(row => validInterval(row) ? row : null);
      draft.exceptions.sort((left, right) => left.date.localeCompare(right.date));
      return days.some(Boolean) || draft.exceptions.length ? { weekly: days, exceptions: draft.exceptions } : undefined;
    }
  };
}
