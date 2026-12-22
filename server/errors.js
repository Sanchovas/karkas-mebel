export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function notFound() {
  return new HttpError(404, 'not_found', 'Ресурс не найден.');
}

export function errorResponse(error, _req, res, next) {
  if (res.headersSent) return next(error);
  let issue = error;
  if (error.type === 'entity.too.large') {
    issue = new HttpError(413, 'body_too_large', 'Размер запроса превышает допустимый.');
  } else if (error.type === 'entity.parse.failed' || error instanceof URIError) {
    issue = new HttpError(400, 'invalid_input', 'Некорректный формат запроса.');
  } else if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
    issue = new HttpError(415, 'unsupported_media_type', 'Отправьте данные в формате JSON UTF-8 без сжатия.');
  } else if (error.status === 404 && !(error instanceof HttpError)) {
    issue = notFound();
  }
  if (!(issue instanceof HttpError)) {
    console.error(error);
    issue = new HttpError(500, 'internal_error', 'Не удалось обработать запрос. Повторите попытку позже.');
  }
  if (issue.retryAfter) res.set('Retry-After', String(issue.retryAfter));
  res.status(issue.status).json({ error: { code: issue.code, message: issue.message } });
}
