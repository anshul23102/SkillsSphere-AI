import AppError from "../utils/AppError.js";
import logger from "../utils/logger.js";

/**
 * Pagination Configuration
 *
 * Prevents OOM errors by enforcing strict pagination limits on queries.
 * Prevents DoS attacks by limiting maximum page size.
 */
const PAGINATION_CONFIG = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 20,
  MAX_LIMIT: 100,
  MIN_LIMIT: 1,
  MAX_PAGE: 10000, // Prevent deep pagination abuse
};

/**
 * Middleware: Extract and validate pagination parameters
 *
 * Prevents OOM by enforcing pagination limits on all list endpoints.
 * - page: Current page (1-based), max 10000
 * - limit: Results per page, max 100 (default 20)
 * - offset: Alternative to page (calculated as (page - 1) * limit)
 *
 * Usage:
 *   router.get("/items", paginationMiddleware, controller);
 *
 * In controller:
 *   const { page, limit, skip } = req.pagination;
 */
export const paginationMiddleware = (req, res, next) => {
  try {
    // Parse page parameter (1-based indexing)
    const rawPage = parseInt(req.query.page, 10);
    const page = Number.isNaN(rawPage)
      ? PAGINATION_CONFIG.DEFAULT_PAGE
      : Math.max(
          PAGINATION_CONFIG.DEFAULT_PAGE,
          Math.min(rawPage, PAGINATION_CONFIG.MAX_PAGE)
        );

    // Parse limit parameter
    const rawLimit = parseInt(req.query.limit, 10);
    const limit = Number.isNaN(rawLimit)
      ? PAGINATION_CONFIG.DEFAULT_LIMIT
      : Math.max(
          PAGINATION_CONFIG.MIN_LIMIT,
          Math.min(rawLimit, PAGINATION_CONFIG.MAX_LIMIT)
        );

    // Calculate skip for MongoDB
    const skip = (page - 1) * limit;

    // Attach pagination info to request
    req.pagination = {
      page,
      limit,
      skip,
      offset: skip,
    };

    logger.debug(
      `[Pagination] Page ${page}, Limit ${limit}, Skip ${skip} for ${req.path}`
    );

    next();
  } catch (err) {
    logger.error(`[Pagination] Error parsing pagination params: ${err.message}`);
    next(new AppError("Invalid pagination parameters", 400));
  }
};

/**
 * Build paginated response with metadata
 *
 * Consistent response format for all paginated endpoints.
 * Includes pagination metadata for client-side infinite scroll or pagination UI.
 *
 * Usage:
 *   const pagination = buildPaginationMeta(totalCount, req.pagination);
 *   res.json({ ...pagination, data: items });
 */
export const buildPaginationMeta = (totalCount, pagination) => {
  const { page, limit } = pagination;
  const totalPages = Math.ceil(totalCount / limit);
  const hasNextPage = page < totalPages;
  const hasPrevPage = page > 1;

  return {
    pagination: {
      total: totalCount,
      count: null, // Set by caller with items.length
      page,
      limit,
      totalPages,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Enforce pagination on MongoDB queries
 *
 * Helper function to apply pagination to a query safely.
 *
 * Usage:
 *   const jobs = await applyPaginationToQuery(
 *     JobPosting.find(filters).sort(...),
 *     req.pagination
 *   );
 */
export const applyPaginationToQuery = (query, pagination) => {
  const { skip, limit } = pagination;
  return query.skip(skip).limit(limit);
};

/**
 * Get pagination config (for testing or configuration)
 */
export const getPaginationConfig = () => PAGINATION_CONFIG;

/**
 * Validate pagination parameters manually
 *
 * For use in controllers that don't use middleware.
 *
 * Usage:
 *   const pagination = validatePaginationParams(req.query);
 */
export const validatePaginationParams = (queryParams = {}) => {
  const page = Math.max(
    PAGINATION_CONFIG.DEFAULT_PAGE,
    Math.min(
      parseInt(queryParams.page, 10) || PAGINATION_CONFIG.DEFAULT_PAGE,
      PAGINATION_CONFIG.MAX_PAGE
    )
  );

  const limit = Math.max(
    PAGINATION_CONFIG.MIN_LIMIT,
    Math.min(
      parseInt(queryParams.limit, 10) || PAGINATION_CONFIG.DEFAULT_LIMIT,
      PAGINATION_CONFIG.MAX_LIMIT
    )
  );

  const skip = (page - 1) * limit;

  return {
    page,
    limit,
    skip,
    offset: skip,
  };
};
