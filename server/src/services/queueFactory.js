import Queue from "bull";
import logger from "../utils/logger.js";
import { getRedisClient } from "../config/redis.js";

const queues = new Map();

export const createQueue = (queueName, options = {}) => {
  if (queues.has(queueName)) {
    return queues.get(queueName);
  }

  const redisClient = getRedisClient();
  const queue = new Queue(queueName, {
    redis: {
      host: redisClient.options.host || "127.0.0.1",
      port: redisClient.options.port || 6379,
      password: redisClient.options.password,
      db: redisClient.options.db || 0,
    },
    defaultJobOptions: {
      attempts: options.attempts || 3,
      backoff: {
        type: "exponential",
        delay: options.backoffDelay || 2000,
      },
      removeOnComplete: options.removeOnComplete !== false,
      removeOnFail: false,
      ...options.jobOptions,
    },
    settings: {
      maxStalledCount: 2,
      lockRenewTime: 5000,
      lockDuration: 30000,
      maxRetriesPerJob: options.maxRetries || 3,
      ...options.settings,
    },
  });

  queue.on("error", (err) => {
    logger.error(`[Queue ${queueName}] Queue error: ${err.message}`, err);
  });

  queue.on("failed", (job, err) => {
    logger.error(
      `[Queue ${queueName}] Job ${job.id} failed after ${job.attemptsMade} attempts: ${err.message}`
    );
  });

  queue.on("completed", (job) => {
    logger.debug(`[Queue ${queueName}] Job ${job.id} completed successfully`);
  });

  queues.set(queueName, queue);
  return queue;
};

export const getQueue = (queueName) => {
  return queues.get(queueName);
};

export const closeAllQueues = async () => {
  for (const [name, queue] of queues.entries()) {
    try {
      await queue.close();
      logger.info(`[Queues] Closed queue: ${name}`);
    } catch (err) {
      logger.error(`[Queues] Failed to close queue ${name}: ${err.message}`);
    }
  }
  queues.clear();
};
