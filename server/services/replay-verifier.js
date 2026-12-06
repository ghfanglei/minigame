'use strict';

const Engine = require('../../engine.js');

class ReplayVerifier {
  /**
   * Verify a completed stage replay deterministically against Engine.
   * @param {Object} opts
   * @param {'streak'|'daily'} [opts.mode='streak']
   * @param {number} opts.seed
   * @param {number} [opts.stageNum=1]
   * @param {Array} [opts.actions]
   * @param {Array} [opts.moves]
   * @param {Object} [opts.usedProps]
   * @param {number} opts.reportedScore
   */
  static verifyStageReplay(opts = {}) {
    const mode = opts.mode === 'daily' ? 'daily' : 'streak';
    const seed = opts.seed >>> 0;
    const stageNum = Math.max(1, Math.floor(Number(opts.stageNum) || 1));
    const usedProps = opts.usedProps || {};
    const rewindCount = Number(usedProps.rewind) || 0;
    const rerollCount = Number(usedProps.reroll) || 0;

    if (rewindCount < 0 || rerollCount < 0 || rewindCount > 1 || rerollCount > 1) {
      return { valid: false, reason: 'PROP_LIMIT_EXCEEDED', verifiedScore: 0 };
    }

    const actionList = Array.isArray(opts.actions)
      ? opts.actions
      : (Array.isArray(opts.moves) ? opts.moves : null);

    if (!actionList || actionList.length === 0) {
      return { valid: false, reason: 'EMPTY_ACTIONS', verifiedScore: 0 };
    }
    if (actionList.length > 600) {
      return { valid: false, reason: 'ACTION_LOG_OVERSIZE', verifiedScore: 0 };
    }

    const simState = Engine.createMatchState({ mode, seed, stageNum });

    for (let i = 0; i < actionList.length; i++) {
      const step = actionList[i];
      if (!step || typeof step !== 'object') {
        return { valid: false, reason: `ILLEGAL_MOVE_AT_STEP_${i}`, verifiedScore: 0 };
      }

      let normalized = step;
      if (!step.type && Number.isInteger(step.p1) && Number.isInteger(step.p2)) {
        normalized = { seat: step.player || step.seat || 1, type: 'edge', a: step.p1, b: step.p2 };
      }

      const res = Engine.applyAction(simState, normalized);
      if (!res || !res.ok) {
        return { valid: false, reason: `ILLEGAL_MOVE_AT_STEP_${i}`, verifiedScore: 0 };
      }
    }

    if ((simState.rewindsUsed || 0) > rewindCount) {
      return { valid: false, reason: 'PROP_LIMIT_EXCEEDED', verifiedScore: 0 };
    }

    if (simState.phase !== 'ended') {
      return { valid: false, reason: 'GAME_NOT_TERMINATED', verifiedScore: 0 };
    }

    const verifiedScore = simState.commercialScore || 0;
    const reported = Number(opts.reportedScore);
    if (!Number.isFinite(reported) || Math.abs(verifiedScore - reported) > 0) {
      return {
        valid: false,
        reason: 'SCORE_MISMATCH',
        verifiedScore,
        reportedScore: reported
      };
    }

    return {
      valid: true,
      won: simState.winner === 1,
      verifiedScore,
      playerTris: simState.playerTrisCount || 0,
      assimilatedCount: simState.assimilatedCount || 0,
      boardScores: simState.scores
    };
  }
}

module.exports = { ReplayVerifier };
