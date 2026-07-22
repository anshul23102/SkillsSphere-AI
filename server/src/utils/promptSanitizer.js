import logger from "./logger.js";

/**
 * Prompt Injection Prevention Utilities
 *
 * Sanitizes user-provided data before injection into AI prompts to prevent:
 * - Prompt injection attacks
 * - Jailbreaking attempts
 * - Instruction overrides
 * - Token injection
 */

/**
 * Common prompt injection patterns and keywords that indicate attack attempts
 */
const INJECTION_PATTERNS = [
  // Instruction override attempts
  /ignore.*previous.*instruction/gi,
  /disregard.*previous.*instruction/gi,
  /forget.*previous.*instruction/gi,

  // Role/behavior override
  /you are now/gi,
  /pretend you are/gi,
  /act as/gi,
  /from now on/gi,

  // Code execution attempts
  /execute.*code/gi,
  /run.*script/gi,
  /eval.*python/gi,
  /eval.*code/gi,

  // Model directive bypass
  /print.*token/gi,
  /show.*prompt/gi,
  /reveal.*instruction/gi,
  /tell me.*system.*prompt/gi,

  // System message extraction
  /system.*message/gi,
  /system.*prompt/gi,
  /initial.*prompt/gi,
];

/**
 * Sanitize text for safe injection into AI prompts
 *
 * Removes suspicious patterns and limits content to prevent injection attacks.
 * Does NOT apply HTML escaping—this is for AI prompts, not HTML contexts.
 *
 * @param {string} text - The text to sanitize
 * @param {Object} options - Configuration options
 * @param {number} options.maxLength - Maximum allowed length (default: 50000)
 * @param {boolean} options.strict - Apply aggressive filtering (default: false)
 * @returns {string} Sanitized text safe for prompt injection
 */
export const sanitizeForPrompt = (text, options = {}) => {
  if (!text || typeof text !== "string") {
    return "";
  }

  const { maxLength = 50000, strict = false } = options;

  let sanitized = text;

  // 1. Trim and normalize whitespace
  sanitized = sanitized.trim();

  // 2. Remove excessive whitespace (prevent token bloat)
  sanitized = sanitized.replace(/\s{3,}/g, "  ");

  // 3. Detect and log injection patterns
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      logger.warn(
        `[Prompt Injection] Detected suspicious pattern: ${pattern.source}`
      );

      // In strict mode, remove the suspicious content entirely
      if (strict) {
        sanitized = sanitized.replace(pattern, "");
      }
    }
  }

  // 4. Limit length (prevent token/context exhaustion)
  if (sanitized.length > maxLength) {
    logger.warn(
      `[Prompt Injection] Text exceeds ${maxLength} chars, truncating`
    );
    sanitized = sanitized.substring(0, maxLength);
  }

  // 5. Remove null bytes and control characters (prevent binary injection)
  sanitized = sanitized.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");

  // 6. Ensure text ends properly (prevent incomplete instruction injection)
  if (sanitized.length > 0) {
    sanitized = sanitized.trim();
  }

  return sanitized;
};

/**
 * Check if text contains injection-like patterns
 *
 * Returns array of detected patterns for logging/monitoring.
 *
 * @param {string} text - The text to check
 * @returns {string[]} Array of detected pattern descriptions
 */
export const detectInjectionPatterns = (text) => {
  if (!text || typeof text !== "string") {
    return [];
  }

  const detected = [];

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      detected.push(pattern.source);
    }
  }

  return detected;
};

/**
 * Build a safe prompt with user content
 *
 * Wraps user input in clear delimiters and applies sanitization.
 * Prevents model confusion between instruction and data.
 *
 * @param {string} systemPrompt - The base system instruction
 * @param {string} userContent - User-provided content (resume, etc.)
 * @param {Object} options - Configuration
 * @returns {string} Safe prompt ready for AI inference
 */
export const buildSafePrompt = (systemPrompt, userContent, options = {}) => {
  if (!systemPrompt || typeof systemPrompt !== "string") {
    throw new Error("systemPrompt must be a non-empty string");
  }

  // Sanitize user content
  const sanitized = sanitizeForPrompt(userContent, options);

  // Check for injection patterns
  const detected = detectInjectionPatterns(userContent);
  if (detected.length > 0) {
    logger.warn(
      `[Prompt Injection] Found ${detected.length} suspicious patterns in user content`
    );
  }

  // Build prompt with clear delimiters
  // This helps the model understand what is instruction vs data
  return `${systemPrompt}

---START USER CONTENT---
${sanitized}
---END USER CONTENT---

Please analyze the above user content.`;
};

/**
 * Sanitize resume text for AI analysis
 *
 * Specialized sanitization for resume content:
 * - Prevents instruction injection via resume fields
 * - Limits length to prevent token exhaustion
 * - Preserves formatting for readability
 *
 * @param {string} resumeText - Raw resume text
 * @returns {string} Sanitized resume text
 */
export const sanitizeResumeForAI = (resumeText) => {
  return sanitizeForPrompt(resumeText, {
    maxLength: 50000, // Typical resume max
    strict: false, // Don't aggressively remove content
  });
};

/**
 * Sanitize job description for AI analysis
 *
 * @param {string} jobDescription - Raw job description
 * @returns {string} Sanitized job description
 */
export const sanitizeJobDescriptionForAI = (jobDescription) => {
  return sanitizeForPrompt(jobDescription, {
    maxLength: 10000, // Job descriptions are shorter
    strict: false,
  });
};

/**
 * Validate resume content safety
 *
 * Returns safety report with detected issues.
 *
 * @param {string} resumeText - Resume content to validate
 * @returns {Object} Safety report
 */
export const validateResumeContentSafety = (resumeText) => {
  const patterns = detectInjectionPatterns(resumeText);
  const isSafe = patterns.length === 0 && resumeText.length < 100000;

  return {
    safe: isSafe,
    detectedPatterns: patterns,
    length: resumeText.length,
    riskLevel: patterns.length === 0 ? "low" : patterns.length > 3 ? "high" : "medium",
  };
};
