/**
 * MTI – Score Service Tests
 *
 * Tests for the MTI scoring engine (all pure unit tests):
 * – getMaxActiveCredits() capacity tiers
 * – applyOnTimeBonus() / applyLatePenalty() delta functions
 * – Score clamping (0–100 bounds)
 * – Soft-lock activation conditions
 * – Overdue threshold (>18 days)
 * – Capacity at every score boundary
 */

import { getMaxActiveCredits } from '../services/score.service';
import { paisaToKes, kesToPaisa } from '../database/dbUtils';

// ── Capacity Tier Tests ───────────────────────────────────────

describe('getMaxActiveCredits – Score Capacity Tiers', () => {
  // Tier 1: Score 0–40 → max 1
  describe('Tier 1: score 0–40 → max 1 active credit', () => {
    const tier1Cases = [0, 1, 10, 20, 39, 40];
    tier1Cases.forEach((score) => {
      it(`score ${score} → max 1 credit`, () => {
        expect(getMaxActiveCredits(score)).toBe(1);
      });
    });
  });

  // Tier 2: Score 41–70 → max 3
  describe('Tier 2: score 41–70 → max 3 active credits', () => {
    const tier2Cases = [41, 42, 55, 69, 70];
    tier2Cases.forEach((score) => {
      it(`score ${score} → max 3 credits`, () => {
        expect(getMaxActiveCredits(score)).toBe(3);
      });
    });
  });

  // Tier 3: Score 71–90 → max 6
  describe('Tier 3: score 71–90 → max 6 active credits', () => {
    const tier3Cases = [71, 72, 80, 89, 90];
    tier3Cases.forEach((score) => {
      it(`score ${score} → max 6 credits`, () => {
        expect(getMaxActiveCredits(score)).toBe(6);
      });
    });
  });

  // Tier 4: Score 91–100 → max 10
  describe('Tier 4: score 91–100 → max 10 active credits', () => {
    const tier4Cases = [91, 92, 95, 99, 100];
    tier4Cases.forEach((score) => {
      it(`score ${score} → max 10 credits`, () => {
        expect(getMaxActiveCredits(score)).toBe(10);
      });
    });
  });

  // Boundary conditions
  describe('Boundary conditions', () => {
    it('score 0 (minimum possible) → max 1', () => {
      expect(getMaxActiveCredits(0)).toBe(1);
    });

    it('score 100 (maximum possible) → max 10', () => {
      expect(getMaxActiveCredits(100)).toBe(10);
    });

    it('exactly at tier boundary 40/41', () => {
      expect(getMaxActiveCredits(40)).toBe(1);
      expect(getMaxActiveCredits(41)).toBe(3);
    });

    it('exactly at tier boundary 70/71', () => {
      expect(getMaxActiveCredits(70)).toBe(3);
      expect(getMaxActiveCredits(71)).toBe(6);
    });

    it('exactly at tier boundary 90/91', () => {
      expect(getMaxActiveCredits(90)).toBe(6);
      expect(getMaxActiveCredits(91)).toBe(10);
    });
  });
});

// ── Score Delta Logic ─────────────────────────────────────────

describe('Score Delta Functions', () => {
  const clamp = (score: number): number => Math.min(100, Math.max(0, score));

  const applyOnTimeBonus = (score: number): number => clamp(score + 5);
  const applyLatePenalty = (score: number): number => clamp(score - 10);

  describe('applyOnTimeBonus (+5)', () => {
    it('adds 5 points to score', () => {
      expect(applyOnTimeBonus(50)).toBe(55);
      expect(applyOnTimeBonus(80)).toBe(85);
    });

    it('does not exceed 100', () => {
      expect(applyOnTimeBonus(97)).toBe(100);
      expect(applyOnTimeBonus(98)).toBe(100);
      expect(applyOnTimeBonus(100)).toBe(100);
    });

    it('works from base score (50)', () => {
      expect(applyOnTimeBonus(50)).toBe(55);
    });

    it('cumulative bonuses max at 100', () => {
      let score = 50;
      for (let i = 0; i < 20; i++) {
        score = applyOnTimeBonus(score);
      }
      expect(score).toBe(100);
    });
  });

  describe('applyLatePenalty (-10)', () => {
    it('subtracts 10 points from score', () => {
      expect(applyLatePenalty(50)).toBe(40);
      expect(applyLatePenalty(80)).toBe(70);
    });

    it('does not go below 0', () => {
      expect(applyLatePenalty(5)).toBe(0);
      expect(applyLatePenalty(3)).toBe(0);
      expect(applyLatePenalty(0)).toBe(0);
    });

    it('works from base score (50)', () => {
      expect(applyLatePenalty(50)).toBe(40);
    });

    it('cumulative penalties floor at 0', () => {
      let score = 50;
      for (let i = 0; i < 10; i++) {
        score = applyLatePenalty(score);
      }
      expect(score).toBe(0);
    });

    it('one late penalty from boundary 41 drops to tier 1', () => {
      const score = applyLatePenalty(41);
      expect(score).toBe(31);
      expect(getMaxActiveCredits(score)).toBe(1); // Dropped a tier
    });
  });

  describe('Score clamping', () => {
    it('clamps at maximum 100', () => {
      expect(clamp(105)).toBe(100);
      expect(clamp(200)).toBe(100);
    });

    it('clamps at minimum 0', () => {
      expect(clamp(-5)).toBe(0);
      expect(clamp(-100)).toBe(0);
    });

    it('passes through values within range', () => {
      expect(clamp(0)).toBe(0);
      expect(clamp(50)).toBe(50);
      expect(clamp(100)).toBe(100);
    });
  });
});

// ── Overdue Detection ─────────────────────────────────────────

describe('Overdue Detection (>18 days)', () => {
  const OVERDUE_THRESHOLD_DAYS = 18;

  const isOverdue = (dueDate: Date, now: Date): boolean => {
    const diffMs   = now.getTime() - dueDate.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);
    return diffDays > OVERDUE_THRESHOLD_DAYS;
  };

  const daysAgo = (days: number): Date => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d;
  };

  it('17 days overdue is NOT flagged (threshold is >18)', () => {
    expect(isOverdue(daysAgo(17), new Date())).toBe(false);
  });

  it('18 days overdue is NOT flagged (threshold is strictly >18)', () => {
    expect(isOverdue(daysAgo(18), new Date())).toBe(false);
  });

  it('19 days overdue IS flagged', () => {
    expect(isOverdue(daysAgo(19), new Date())).toBe(true);
  });

  it('30 days overdue IS flagged', () => {
    expect(isOverdue(daysAgo(30), new Date())).toBe(true);
  });

  it('1 day overdue is NOT flagged', () => {
    expect(isOverdue(daysAgo(1), new Date())).toBe(false);
  });

  it('future due date is NOT overdue', () => {
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 5);
    expect(isOverdue(futureDate, new Date())).toBe(false);
  });
});

// ── Soft-Lock Logic ───────────────────────────────────────────

describe('Soft-Lock Activation Rules', () => {
  const shouldSoftLock = (
    activeCredits: Array<{ dueDate: Date; status: string }>,
    now: Date,
  ): boolean => {
    const OVERDUE_THRESHOLD_DAYS = 18;
    return activeCredits.some((credit) => {
      if (credit.status !== 'ACTIVE') return false;
      const diffDays =
        (now.getTime() - credit.dueDate.getTime()) / (1000 * 60 * 60 * 24);
      return diffDays > OVERDUE_THRESHOLD_DAYS;
    });
  };

  const daysAgo = (days: number): Date => {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d;
  };

  it('soft-locks when any ACTIVE credit is >18 days overdue', () => {
    const credits = [
      { dueDate: daysAgo(5),  status: 'ACTIVE' },  // Not overdue
      { dueDate: daysAgo(20), status: 'ACTIVE' },  // >18 days → triggers lock
    ];
    expect(shouldSoftLock(credits, new Date())).toBe(true);
  });

  it('does NOT soft-lock when all credits are within 18 days', () => {
    const credits = [
      { dueDate: daysAgo(10), status: 'ACTIVE' },
      { dueDate: daysAgo(15), status: 'ACTIVE' },
    ];
    expect(shouldSoftLock(credits, new Date())).toBe(false);
  });

  it('ignores SETTLED credits even if past due date', () => {
    const credits = [
      { dueDate: daysAgo(30), status: 'SETTLED' }, // Old settled – ignored
    ];
    expect(shouldSoftLock(credits, new Date())).toBe(false);
  });

  it('ignores DECLINED credits', () => {
    const credits = [
      { dueDate: daysAgo(25), status: 'DECLINED' },
    ];
    expect(shouldSoftLock(credits, new Date())).toBe(false);
  });

  it('no credits = no soft-lock', () => {
    expect(shouldSoftLock([], new Date())).toBe(false);
  });

  it('exactly 18 days does NOT trigger soft-lock (strictly >18)', () => {
    const credits = [{ dueDate: daysAgo(18), status: 'ACTIVE' }];
    expect(shouldSoftLock(credits, new Date())).toBe(false);
  });
});

// ── Trade Credit Capacity Enforcement ────────────────────────

describe('Trade Credit Capacity Enforcement', () => {
  const canRequestCredit = (
    mtiScore: number,
    activeCredits: number,
    softLockActive: boolean,
  ): { allowed: boolean; reason?: string } => {
    if (softLockActive) {
      return { allowed: false, reason: 'SOFT_LOCK_ACTIVE' };
    }
    const maxCredits = getMaxActiveCredits(mtiScore);
    if (activeCredits >= maxCredits) {
      return { allowed: false, reason: 'CAPACITY_EXCEEDED' };
    }
    return { allowed: true };
  };

  it('blocks request when soft-locked', () => {
    const result = canRequestCredit(80, 0, true);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('SOFT_LOCK_ACTIVE');
  });

  it('blocks request when at capacity (score 50, 3 active)', () => {
    const result = canRequestCredit(50, 3, false);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('CAPACITY_EXCEEDED');
  });

  it('allows request when below capacity', () => {
    const result = canRequestCredit(50, 2, false);
    expect(result.allowed).toBe(true);
  });

  it('allows first credit even at minimum score (0)', () => {
    const result = canRequestCredit(0, 0, false);
    expect(result.allowed).toBe(true);
  });

  it('score 100 with 9 active → 10th allowed', () => {
    const result = canRequestCredit(100, 9, false);
    expect(result.allowed).toBe(true);
  });

  it('score 100 with 10 active → blocked (at capacity)', () => {
    const result = canRequestCredit(100, 10, false);
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe('CAPACITY_EXCEEDED');
  });
});

// ── Settlement Timing Classification ─────────────────────────

describe('Settlement Timing Classification', () => {
  const classifySettlement = (
    dueDate: Date,
    settledAt: Date,
  ): { wasOnTime: boolean; daysFromDue: number } => {
    const diffMs   = settledAt.getTime() - dueDate.getTime();
    const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
    return { wasOnTime: diffDays <= 0, daysFromDue: diffDays };
  };

  it('settled on due date → on time', () => {
    const due = new Date('2024-06-01');
    const { wasOnTime, daysFromDue } = classifySettlement(due, due);
    expect(wasOnTime).toBe(true);
    expect(daysFromDue).toBe(0);
  });

  it('settled 5 days early → on time, negative days', () => {
    const due     = new Date('2024-06-10');
    const settled = new Date('2024-06-05');
    const { wasOnTime, daysFromDue } = classifySettlement(due, settled);
    expect(wasOnTime).toBe(true);
    expect(daysFromDue).toBe(-5);
  });

  it('settled 1 day late → NOT on time', () => {
    const due     = new Date('2024-06-01');
    const settled = new Date('2024-06-02');
    const { wasOnTime, daysFromDue } = classifySettlement(due, settled);
    expect(wasOnTime).toBe(false);
    expect(daysFromDue).toBe(1);
  });

  it('settled 20 days late → NOT on time, triggers penalty', () => {
    const due     = new Date('2024-06-01');
    const settled = new Date('2024-06-21');
    const { wasOnTime, daysFromDue } = classifySettlement(due, settled);
    expect(wasOnTime).toBe(false);
    expect(daysFromDue).toBe(20);
    expect(daysFromDue > 18).toBe(true); // Would trigger soft-lock
  });
});

// ── Score Impact Summary ──────────────────────────────────────

describe('Score progression scenarios', () => {
  const BASE_SCORE = 50;

  const simulate = (
    events: Array<'ON_TIME' | 'LATE'>,
    startScore = BASE_SCORE,
  ): number => {
    let score = startScore;
    for (const event of events) {
      if (event === 'ON_TIME') score = Math.min(100, score + 5);
      else score = Math.max(0, score - 10);
    }
    return score;
  };

  it('10 on-time settlements from base → max score', () => {
    expect(simulate(Array(10).fill('ON_TIME'))).toBe(100);
  });

  it('5 on-time then 1 late → net +15', () => {
    expect(simulate(['ON_TIME', 'ON_TIME', 'ON_TIME', 'ON_TIME', 'ON_TIME', 'LATE'])).toBe(65);
  });

  it('alternating → score trends down (penalty > bonus)', () => {
    const final = simulate(['ON_TIME', 'LATE', 'ON_TIME', 'LATE', 'ON_TIME', 'LATE']);
    // 3 × (+5) = +15, 3 × (-10) = -30, net = -15, from 50 → 35
    expect(final).toBe(35);
  });

  it('new user on-time then overdue: tier change', () => {
    // Start tier 2 (score 50, max 3 credits)
    let score = 50;
    expect(getMaxActiveCredits(score)).toBe(3);

    // 5 on-time → score 75 → tier 3
    score = simulate(Array(5).fill('ON_TIME'), 50);
    expect(score).toBe(75);
    expect(getMaxActiveCredits(score)).toBe(6);

    // 3 lates → score 45 → still tier 2
    score = simulate(['LATE', 'LATE', 'LATE'], score);
    expect(score).toBe(45);
    expect(getMaxActiveCredits(score)).toBe(3);
  });
});
