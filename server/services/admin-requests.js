import { notFound } from '../errors.js';
import { encodeRequestCursor, validateRequestStatusBody } from '../validation/admin.js';

function parseSnapshot(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function productNameOf(product) {
  return typeof product?.name === 'string' && product.name.trim() ? product.name : null;
}

function toSummary(row) {
  return {
    id: row.id,
    topic: row.topic,
    status: row.status,
    productName: productNameOf(parseSnapshot(row.product_snapshot_json)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toRequest(row) {
  return {
    id: row.id,
    version: row.version,
    topic: row.topic,
    status: row.status,
    contact: { kind: row.contact_kind, id: row.contact_id },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    productId: row.product_id ?? null,
    product: parseSnapshot(row.product_snapshot_json),
    configuration: parseSnapshot(row.configuration_json),
    calculation: parseSnapshot(row.calculation_json),
  };
}

export function adminRequestService(repository) {
  function requireRow(id) {
    const row = repository.findRequest(id);
    if (!row) throw notFound();
    return row;
  }

  return {
    list({ status = null, topic = null, limit, cursor = null }) {
      const { rows, total } = repository.listRequests({
        status,
        topic,
        cursor,
        limit: limit + 1,
      });
      const hasMore = rows.length > limit;
      const pageRows = hasMore ? rows.slice(0, limit) : rows;
      const last = pageRows.at(-1);
      const nextCursor = hasMore && last
        ? encodeRequestCursor({
          createdAt: last.created_at,
          id: last.id,
          status,
          topic,
        })
        : null;
      return {
        items: pageRows.map(toSummary),
        total,
        limit,
        nextCursor,
      };
    },

    get(id) {
      return toRequest(requireRow(id));
    },

    updateStatus(id, body) {
      return repository.transaction(() => {
        requireRow(id);
        const values = validateRequestStatusBody(body);
        repository.updateRequestStatus(id, values.status);
        return toRequest(requireRow(id));
      });
    },

    overview() {
      const counts = repository.overviewRequestCounts();
      return {
        total: counts.total,
        newTotal: counts.newTotal,
        recent: repository.recentRequests(5).map(toSummary),
      };
    },
  };
}
