/**
 * Hourly tick: if organic auto-post is enabled, fill today's remaining quota
 * (default 50/day) from the pending product queue.
 */
const { env } = require('../config/env');
const logger = require('../utils/logger');
const metaOrganic = require('../services/meta/metaOrganicPublish.service');

const HOUR_MS = 60 * 60 * 1000;
let timer = null;

function targetHourUtc() {
  const n = Number(env.META_ORGANIC_POST_HOUR_UTC);
  if (Number.isFinite(n) && n >= 0 && n <= 23) return Math.floor(n);
  return 8; // 08:00 UTC ≈ 10:00 Beirut (winter)
}

function shouldRunThisHour() {
  const hour = new Date().getUTCHours();
  // Run at/after target hour so a late restart still drains today's quota.
  return hour >= targetHourUtc();
}

async function tick() {
  if (!metaOrganic.isEnabled() || !metaOrganic.isConfigured()) return;
  if (!shouldRunThisHour()) return;

  try {
    const stats = await metaOrganic.getQueueStats();
    if (stats.remainingToday <= 0) return;
    if (stats.pendingTotal <= 0 && stats.remainingToday > 0) {
      // Still try backfill+batch in case pending filter missed never-queued catalog.
    }
    logger.info('organicPostScheduler: starting daily batch', {
      remainingToday: stats.remainingToday,
      pendingTotal: stats.pendingTotal,
      dailyLimit: stats.dailyLimit,
    });
    const result = await metaOrganic.processDailyBatch({ backfill: true });
    logger.info('organicPostScheduler: batch finished', {
      posted: result.posted,
      failed: result.failed,
      skipped: result.skipped,
      remainingAfter: result.remainingAfter,
    });
  } catch (err) {
    logger.warn('organicPostScheduler tick failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function startOrganicPostScheduler() {
  if (timer) return;
  if (!env.META_ORGANIC_AUTO_POST_ENABLED) {
    logger.info('organicPostScheduler: disabled (META_ORGANIC_AUTO_POST_ENABLED)');
    return;
  }

  // First check shortly after boot, then hourly.
  const bootDelay = setTimeout(() => {
    tick().catch(() => {});
  }, 20_000);
  bootDelay.unref?.();

  timer = setInterval(() => {
    tick().catch(() => {});
  }, HOUR_MS);
  timer.unref?.();

  logger.info('organicPostScheduler: started', {
    dailyLimit: metaOrganic.dailyLimit(),
    postHourUtc: targetHourUtc(),
  });
}

function stopOrganicPostScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = {
  startOrganicPostScheduler,
  stopOrganicPostScheduler,
  tick,
};
