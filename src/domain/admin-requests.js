export const requestStatuses = Object.freeze({
  new: 'Новая',
  in_progress: 'В работе',
  done: 'Завершена',
  canceled: 'Отменена',
});

export const adminRequestLimits = Object.freeze({
  limitDefault: 50,
  limitMax: 100,
});

const dateTimeFormat = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function isRequestStatus(value) {
  return typeof value === 'string' && Object.hasOwn(requestStatuses, value);
}

export function validateRequestStatusFields(input) {
  const errors = {};
  const values = {};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { errors: { _form: 'Проверьте статус заявки.' }, values };
  }
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== 'status') {
    errors._form = 'Проверьте статус заявки.';
    return { errors, values };
  }
  if (!isRequestStatus(input.status)) {
    errors.status = 'Выберите статус из списка.';
    return { errors, values };
  }
  values.status = input.status;
  return { errors, values };
}

export function formatRequestDate(value) {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? dateTimeFormat.format(time) : '—';
}
