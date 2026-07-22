# Socket.IO Authentication Guide

## Overview

Socket.IO connections in this application are protected with JWT-based authentication. All WebSocket connections must provide a valid JWT token during the handshake phase.

## Connection Authentication

### Client-Side Connection

```javascript
import io from "socket.io-client";

const socket = io("https://api.example.com", {
  auth: {
    token: localStorage.getItem("authToken"), // Your JWT token
  },
});

socket.on("connect", () => {
  console.log("Connected");
});

socket.on("connect_error", (error) => {
  console.error("Connection failed:", error.message);
});
```

### Authentication Failure Codes

- `MISSING_TOKEN` - No token provided in handshake
- `INVALID_TOKEN` - Token is expired, malformed, or invalid
- `UNAUTHORIZED` - User lacks permission to access resource

## Event-Level Authentication

All event handlers should enforce authentication using the `requireSocketAuth` middleware:

### Basic Event Handler

```javascript
import { requireSocketAuth } from "./src/middleware/socketAuthMiddleware.js";

socket.on(
  "joinRoom",
  requireSocketAuth((socket, data, callback) => {
    const userId = socket.user._id; // Authenticated user is always available
    const roomId = data.roomId;

    console.log(`User ${userId} joining room ${roomId}`);

    if (callback) {
      callback({ success: true });
    }
  })
);
```

### Resource Ownership Verification

For operations that require resource ownership (e.g., joining a classroom you own):

```javascript
import { verifyOwnership } from "./src/middleware/socketAuthMiddleware.js";
import Classroom from "./src/database/models/Classroom.js";

socket.on(
  "updateClassroom",
  verifyOwnership("classroomId", Classroom, (socket, data, callback) => {
    // Handler code here - ownership already verified
    console.log(`User ${socket.user._id} updating classroom ${data.classroomId}`);

    if (callback) {
      callback({ success: true });
    }
  })
);
```

## Security Best Practices

### 1. Always Use requireSocketAuth

Every event handler should wrap logic with `requireSocketAuth` or `verifyOwnership`:

```javascript
// ❌ Bad: No authentication check
socket.on("sendMessage", (data) => {
  console.log(data);
});

// ✅ Good: Event is authenticated
socket.on(
  "sendMessage",
  requireSocketAuth((socket, data, callback) => {
    console.log(`Message from ${socket.user._id}: ${data.message}`);
  })
);
```

### 2. Verify Resource Ownership

When accessing shared resources, always verify the user owns them:

```javascript
// ✅ Good: Ownership verified before processing
socket.on(
  "deleteInterview",
  verifyOwnership("interviewId", Interview, (socket, data, callback) => {
    // User ownership already validated
    // Safe to process delete
  })
);
```

### 3. Use Callbacks for Error Handling

Always return errors via the callback, not by emitting:

```javascript
// ✅ Good: Error returned via callback
socket.on(
  "joinRoom",
  requireSocketAuth((socket, data, callback) => {
    try {
      // Process request
      callback({ success: true });
    } catch (error) {
      callback(error); // Client receives error
    }
  })
);
```

### 4. Access User Information

Authenticated user data is always available:

```javascript
requireSocketAuth((socket, data, callback) => {
  const user = socket.user; // Full user object from JWT

  console.log(user._id); // User ID
  console.log(user.email); // Email
  console.log(user.role); // User role (if included in JWT)
});
```

## Authentication Flow

```
Client                          Server
  |                                |
  |------ connect (JWT token) ----->|
  |                                |
  |  Handshake Auth Middleware     |
  |  - Validate token             |
  |  - Extract user data          |
  |  - Attach to socket.user      |
  |                                |
  |<----- connection ACK ----------|
  |                                |
  |------ emit "myEvent" ---------->|
  |                                |
  |  requireSocketAuth wrapper     |
  |  - Check socket.user exists    |
  |  - Execute handler             |
  |                                |
  |<----- event response ----------|
```

## Debugging Authentication Issues

### Connection Fails with "Missing auth token"

**Problem**: Client not sending token in auth object

**Solution**:
```javascript
// ✅ Correct: Token in auth object
const socket = io("url", {
  auth: { token: myToken },
});

// ❌ Wrong: Token in query (not recommended)
const socket = io("url?token=myToken");
```

### Connection Succeeds but Events Fail

**Problem**: Event handler not wrapped with `requireSocketAuth`

**Solution**: Ensure all handlers use the authentication middleware

### "Unauthorized" Error on Resource Access

**Problem**: User doesn't own the resource or lacks permissions

**Solution**: Verify resource ownership before performing operations, or check user permissions in your handler

## Security Considerations

1. **Token Storage**: Store JWTs securely (httpOnly cookies preferred)
2. **Token Expiration**: Implement token refresh logic on client-side
3. **HTTPS/WSS**: Always use secure WebSocket (wss://) in production
4. **CORS**: Whitelist only trusted origins in Socket.IO CORS config
5. **Rate Limiting**: Socket.IO rate limiter protects against message floods
6. **Validation**: Always validate and sanitize event data on server

## Monitoring

Authentication events are logged:

```
[Socket Auth] User 507f1f77bcf86cd799439011 connected via lh_-P7-AAAA
[Socket Auth] Unauthenticated socket abc123 attempted to emit "sendMessage" event
[Socket Auth] User 507f1f77bcf86cd799439011 attempted unauthorized access to classroomId 507f1f77bcf86cd799439012
```

Monitor these logs to detect security issues or misconfigurations.
