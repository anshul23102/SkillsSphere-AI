import logger from "../utils/logger.js";
import {
  SOCKET_AUTH_ERROR_CODES,
  createSocketAuthError,
} from "./socketAuthError.js";

/**
 * Socket.IO Event-level Authentication Middleware
 *
 * Enforces that every socket event handler is authenticated.
 * Prevents unauthenticated sockets from emitting or receiving events.
 *
 * Usage:
 *   socket.on("myEvent", requireSocketAuth((socket, data, callback) => {
 *     // Handler code here
 *   }))
 */
export const requireSocketAuth = (handler) => {
  return (socket, data, callback) => {
    if (!socket.user || !socket.user._id) {
      logger.warn(
        `[Socket Auth] Unauthenticated socket ${socket.id} attempted to emit event`
      );

      const error = createSocketAuthError(
        "Socket is not authenticated. Please reconnect with a valid JWT token.",
        SOCKET_AUTH_ERROR_CODES.invalidToken
      );

      if (typeof callback === "function") {
        return callback(error);
      }

      return;
    }

    try {
      return handler(socket, data, callback);
    } catch (err) {
      logger.error(
        `[Socket Auth] Handler error for socket ${socket.id}: ${err.message}`
      );
      if (typeof callback === "function") {
        callback(err);
      }
    }
  };
};

/**
 * Middleware factory: Validate user ownership of resource
 *
 * Prevents users from accessing resources that don't belong to them.
 * Useful for classroom, interview, and chat sockets.
 *
 * Usage:
 *   socket.on("roomJoin", verifyOwnership("roomId", Room, (socket, data) => {
 *     // Handler code
 *   }))
 */
export const verifyOwnership = (resourceIdKey, Model, handler) => {
  return requireSocketAuth(async (socket, data, callback) => {
    const resourceId = data?.[resourceIdKey];

    if (!resourceId) {
      const error = new Error(`Missing required parameter: ${resourceIdKey}`);
      if (typeof callback === "function") return callback(error);
      return;
    }

    try {
      const resource = await Model.findById(resourceId);

      if (!resource) {
        const error = new Error("Resource not found");
        if (typeof callback === "function") return callback(error);
        return;
      }

      // Check ownership (works for User field or Owner field)
      const ownerId = resource.user || resource.owner;
      if (ownerId.toString() !== socket.user._id.toString()) {
        logger.warn(
          `[Socket Auth] User ${socket.user._id} attempted unauthorized access to ${resourceIdKey} ${resourceId}`
        );
        const error = createSocketAuthError(
          "You do not have permission to access this resource",
          SOCKET_AUTH_ERROR_CODES.invalidToken
        );
        if (typeof callback === "function") return callback(error);
        return;
      }

      return handler(socket, data, callback);
    } catch (err) {
      logger.error(
        `[Socket Auth] Ownership verification failed: ${err.message}`
      );
      if (typeof callback === "function") {
        callback(err);
      }
    }
  });
};

/**
 * Log socket authentication events for security auditing
 *
 * Tracks when users connect, disconnect, and fail to authenticate.
 * Useful for detecting brute-force or credential stuffing attacks.
 */
export const createSocketAuthLogger = (io) => {
  return {
    logConnection: (socket) => {
      logger.info(`[Socket Auth] User ${socket.user?._id} connected via ${socket.id}`);
    },

    logDisconnection: (socket, reason) => {
      logger.info(
        `[Socket Auth] User ${socket.user?._id} disconnected (${socket.id}) - Reason: ${reason}`
      );
    },

    logAuthFailure: (socket, reason) => {
      logger.warn(
        `[Socket Auth] Authentication failed for socket ${socket.id} - Reason: ${reason}`
      );
    },

    logUnauthorizedEvent: (socket, event) => {
      logger.warn(
        `[Socket Auth] Unauthenticated socket ${socket.id} attempted to emit "${event}" event`
      );
    },

    logUnauthorizedAccess: (socket, resource) => {
      logger.warn(
        `[Socket Auth] User ${socket.user?._id} attempted unauthorized access to ${resource}`
      );
    },
  };
};

/**
 * Socket.IO Connection Guard
 *
 * Wraps io.on() to ensure authentication is enforced on all connections.
 * Emits authenticated user data and enforces strict error handling.
 */
export const initializeSocketAuthGuard = (io) => {
  const authLogger = createSocketAuthLogger(io);

  io.on("connection", (socket) => {
    // Verify user is authenticated
    if (!socket.user || !socket.user._id) {
      authLogger.logAuthFailure(socket, "No authenticated user attached to socket");
      socket.disconnect(true);
      return;
    }

    authLogger.logConnection(socket);

    // Attach socket ID and user to socket for logging in handlers
    socket.userId = socket.user._id;
    socket.userEmail = socket.user.email;

    // Log disconnection
    socket.on("disconnect", (reason) => {
      authLogger.logDisconnection(socket, reason);
    });

    // Log authentication errors
    socket.on("connect_error", (err) => {
      authLogger.logAuthFailure(socket, err.message);
    });
  });

  return authLogger;
};
