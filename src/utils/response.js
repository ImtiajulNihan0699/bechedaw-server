/** Standard success envelope used by every endpoint. */
export function sendSuccess(res, statusCode, data, extra = {}) {
  return res.status(statusCode).json({ success: true, data, ...extra });
}

/** Success envelope for paginated list endpoints. */
export function sendPaginated(res, items, { page, limit, total }, extra = {}) {
  return res.status(200).json({
    success: true,
    data: items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 0,
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1,
    },
    ...extra,
  });
}
