import logger from "../utils/logger.js";
import { createQueue } from "./queueFactory.js";
import { parseResume } from "../utils/parseResume.js";
import { runPipeline } from "../../../ai-ml/pipeline/runPipeline.js";
import * as resumeService from "../modules/resumes/service.js";
import AnalysisHistory from "../database/models/AnalysisHistory.js";
import Resume from "../database/models/Resume.js";
import crypto from "crypto";
import { removeUploadedFile } from "../middleware/uploadResume.js";

const RESUME_ANALYSIS_QUEUE_NAME = "resume-analysis";
const RESUME_DLQ_NAME = "resume-analysis-dlq";

let analysisQueue = null;
let deadLetterQueue = null;

export const initializeResumeWorker = async () => {
  analysisQueue = createQueue(RESUME_ANALYSIS_QUEUE_NAME, {
    attempts: 3,
    backoffDelay: 5000,
  });

  deadLetterQueue = createQueue(RESUME_DLQ_NAME, {
    attempts: 1,
    removeOnComplete: false,
  });

  analysisQueue.process(5, processResumeAnalysisJob);
  deadLetterQueue.process(1, processDLQJob);

  logger.info("[Resume Worker] Resume analysis worker initialized");
};

const getHash = (text) => {
  return crypto.createHash("sha256").update(text || "").digest("hex");
};

const processDLQJob = async (job) => {
  const { userId, fileId, reason, originalError } = job.data;

  logger.error(
    `[Resume DLQ] Resume analysis failed permanently for user ${userId}, file ${fileId}: ${reason}`,
    { error: originalError, jobId: job.id }
  );

  try {
    await Resume.findByIdAndUpdate(fileId, {
      processingStatus: "failed",
      processingError: reason,
      processingFailedAt: new Date(),
    });
  } catch (err) {
    logger.error(`[Resume DLQ] Failed to update resume status: ${err.message}`);
  }

  return {
    processed: true,
    dlq: true,
    reason,
  };
};

const processResumeAnalysisJob = async (job) => {
  const { userId, fileId, filePath, jobDescription, jobSkills } = job.data;
  const jobId = job.id;

  logger.info(
    `[Resume Worker] Processing analysis job ${jobId} for user ${userId}, file ${fileId}`
  );

  try {
    // Parse resume from file
    const parsedData = await parseResume(filePath);
    logger.debug(`[Resume Worker] Resume parsed successfully for job ${jobId}`);

    // Run analysis pipeline
    const pipelineResult = await runPipeline({
      resumeText: parsedData.resumeText,
      jobDescription: jobDescription || "",
      jobSkills: jobSkills || [],
    });

    logger.debug(`[Resume Worker] Pipeline completed for job ${jobId}`);

    // Save analysis to cache
    const resumeHash = getHash(parsedData.resumeText);
    const jdHash = getHash(jobDescription || "");

    await resumeService.saveCachedAnalysis({
      resumeHash,
      jdHash,
      details: pipelineResult.breakdown || {},
      meta: {
        safeData: {
          name: parsedData.name,
          email: parsedData.email,
          phone: parsedData.phone,
          skills: parsedData.skills,
        },
        verifiedLinks: [],
      },
    });

    // Update resume in database with analysis results
    await Resume.findByIdAndUpdate(fileId, {
      $set: {
        ...pipelineResult,
        jobSkills,
        jobDescription,
        processingStatus: "completed",
        processedAt: new Date(),
      },
    });

    // Save analysis history
    await AnalysisHistory.create({
      user: userId,
      score: pipelineResult.score || 0,
      classification: pipelineResult.classification?.level || "Beginner",
      skills: parsedData.skills || [],
      missingSkills: pipelineResult.skillMatch?.missingSkills || [],
      suggestions: pipelineResult.gapAnalysis?.suggestions || [],
      breakdown: pipelineResult.breakdown || {},
      mode: pipelineResult.mode || "match",
    });

    logger.info(`[Resume Worker] Job ${jobId} completed successfully`);

    return {
      success: true,
      jobId,
      userId,
      fileId,
      score: pipelineResult.score,
    };
  } catch (error) {
    const errorMessage = error.message || "Unknown error during resume analysis";
    logger.error(
      `[Resume Worker] Job ${jobId} failed (attempt ${job.attemptsMade}): ${errorMessage}`,
      error
    );

    // If this is the last attempt, move to DLQ
    if (job.attemptsMade >= (job.opts.attempts || 3)) {
      logger.warn(
        `[Resume Worker] Job ${jobId} exhausted all retries, moving to DLQ`
      );

      try {
        await deadLetterQueue.add(
          {
            userId,
            fileId,
            reason: errorMessage,
            originalError: error.stack,
            jobData: job.data,
          },
          {
            attempts: 1,
            removeOnComplete: false,
          }
        );
      } catch (dlqErr) {
        logger.error(
          `[Resume Worker] Failed to add job to DLQ: ${dlqErr.message}`
        );
      }
    }

    throw error;
  }
};

export const enqueueResumeAnalysis = async (resumeData) => {
  if (!analysisQueue) {
    throw new Error("Resume worker not initialized");
  }

  try {
    const job = await analysisQueue.add(
      {
        userId: resumeData.userId,
        fileId: resumeData.fileId,
        filePath: resumeData.filePath,
        jobDescription: resumeData.jobDescription,
        jobSkills: resumeData.jobSkills,
      },
      {
        jobId: `resume-${resumeData.fileId}-${Date.now()}`,
        delay: resumeData.delay || 0,
      }
    );

    logger.info(
      `[Resume Worker] Enqueued analysis job ${job.id} for resume ${resumeData.fileId}`
    );
    return job;
  } catch (err) {
    logger.error(
      `[Resume Worker] Failed to enqueue analysis job: ${err.message}`
    );
    throw err;
  }
};

export const getResumeQueueStatus = async () => {
  if (!analysisQueue) {
    return null;
  }

  try {
    const counts = await analysisQueue.getJobCounts();
    const dlqCounts = await deadLetterQueue.getJobCounts();

    return {
      analysisQueue: counts,
      deadLetterQueue: dlqCounts,
    };
  } catch (err) {
    logger.error(
      `[Resume Worker] Failed to get queue status: ${err.message}`
    );
    return null;
  }
};

export const getAnalysisQueue = () => analysisQueue;
export const getDeadLetterQueue = () => deadLetterQueue;
