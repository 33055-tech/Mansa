/**
 * MTI – Phase 9 Tests: Frontend UI
 *
 * Tests for:
 * – Login form validation (email format, 6-digit TOTP, empty fields)
 * – Registration form validation (password strength, phone format, role guard)
 * – Settlement breakdown display math (70/30 split rendering)
 * – Score badge tier assignment (4 tiers, boundary cases)
 * – Days-until-due calculation (urgency colours)
 * – Role-based dashboard redirect logic
 * – API client error handling and response shape
 * – Ledger entry formatting (amounts, colours, categories)
 * – MTI score delta display (+5 / -10)
 */

// ── Score Badge Tier Logic ─────────────────────────────────────

describe('MtiScoreBadge – tier assignment', () => {
  type Tier = 'bronze' | 'silver' | 'gold' | 'platinum';

  const getTier = (score: number): Tier => {
    if (score >= 91) return 'platinum';
    if (score >= 71) return 'gold';
    if (score >= 41) return 'silver';
    return 'bronze';
  };

  it('score 0 → bronze', ()      => { expect(getTier(0)).toBe('bronze');   });
  it('score 40 → bronze', ()     => { expect(getTier(40)).toBe('bronze');  });
  it('score 41 → silver', ()     => { expect(getTier(41)).toBe('silver');  });
  it('score 70 → silver', ()     => { expect(getTier(70)).toBe('silver');  });
  it('score 71 → gold', ()       => { expect(getTier(71)).toBe('gold');    });
  it('score 90 → gold', ()       => { expect(getTier(90)).toBe('gold');    });
  it('score 91 → platinum', ()   => { expect(getTier(91)).toBe('platinum');});
  it('score 100 → platinum', ()  => { expect(getTier(100)).toBe('platinum');});
  it('base score 50 → silver', ()=> { expect(getTier(50)).toBe('silver');  });

  it('all tiers have distinct colour classes', () => {
    const TIER_COLOURS: Record<Tier, string> = {
      platinum: 'mti-score-platinum',
      gold:     'mti-score-gold',
      silver:   'mti-score-silver',
      bronze:   'mti-score-bronze',
    };
    const classes = Object.values(TIER_COLOURS);
    const unique  = new Set(classes);
    expect(unique.size).toBe(4);
  });
});

// ── Days Until Due / Urgency Logic ────────────────────────────

describe('Days until due – urgency colour logic', () => {
  const getUrgencyClass = (daysUntilDue: number | null): string => {
    if (daysUntilDue === null)   return 'text-slate-400';
    if (daysUntilDue < 0)        return 'text-red-600';    // Overdue
    if (daysUntilDue === 0)      return 'text-red-600';    // Due today
    if (daysUntilDue <= 3)       return 'text-amber-600';  // Urgent
    return 'text-slate-400';                                // Normal
  };

  it('null dueDate → slate-400 (no urgency)', () => {
    expect(getUrgencyClass(null)).toBe('text-slate-400');
  });

  it('overdue (-5 days) → red', () => {
    expect(getUrgencyClass(-5)).toBe('text-red-600');
  });

  it('due today (0 days) → red', () => {
    expect(getUrgencyClass(0)).toBe('text-red-600');
  });

  it('1 day remaining → amber (urgent)', () => {
    expect(getUrgencyClass(1)).toBe('text-amber-600');
  });

  it('3 days remaining → amber (urgent)', () => {
    expect(getUrgencyClass(3)).toBe('text-amber-600');
  });

  it('4 days remaining → slate (normal)', () => {
    expect(getUrgencyClass(4)).toBe('text-slate-400');
  });

  it('30 days remaining → slate (normal)', () => {
    expect(getUrgencyClass(30)).toBe('text-slate-400');
  });
});

// ── Settlement Display Math ────────────────────────────────────

describe('Settlement breakdown display', () => {
  const computeDisplay = (
    principalKes:      number,
    interestKes:       number,
    facilitationFeeKes: number,
  ) => {
    const wholesalerInterest = Math.floor(interestKes * 70) / 100;
    const platformInterest   = interestKes - wholesalerInterest;
    const wholesalerShare    = principalKes + wholesalerInterest;
    const platformShare      = facilitationFeeKes + platformInterest;
    const totalPaid          = principalKes + interestKes + facilitationFeeKes;

    return { wholesalerShare, platformShare, totalPaid, wholesalerInterest, platformInterest };
  };

  it('total = wholesaler + platform', () => {
    const { totalPaid, wholesalerShare, platformShare } = computeDisplay(10000, 500, 59);
    expect(wholesalerShare + platformShare).toBeCloseTo(totalPaid, 2);
  });

  it('KES 10,000 at 5% interest, tier-1 fee', () => {
    const { wholesalerShare, platformShare } = computeDisplay(10000, 500, 59);
    expect(wholesalerShare).toBe(10350);  // 10,000 + 350 (70% of 500)
    expect(platformShare).toBe(209);      // 59 + 150 (30% of 500)
  });

  it('wholesaler share > 70% of total (includes principal)', () => {
    const { wholesalerShare, totalPaid } = computeDisplay(20000, 1000, 150);
    expect(wholesalerShare / totalPaid).toBeGreaterThan(0.9); // ~95% incl principal
  });

  it('platform share is always positive', () => {
    const { platformShare } = computeDisplay(5000, 250, 59);
    expect(platformShare).toBeGreaterThan(0);
  });
});

// ── Login Form Validation Logic ───────────────────────────────

describe('Login form validation', () => {
  const validateLogin = (email: string, password: string) => {
    const errors: string[] = [];
    if (!email)                                 errors.push('Email is required');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Invalid email format');
    if (!password)                              errors.push('Password is required');
    if (password && password.length < 1)        errors.push('Password is required');
    return errors;
  };

  it('accepts valid email and password', () => {
    expect(validateLogin('user@mti.co.ke', 'ValidPass@1')).toHaveLength(0);
  });

  it('rejects empty email', () => {
    const errs = validateLogin('', 'ValidPass@1');
    expect(errs.some(e => e.includes('Email'))).toBe(true);
  });

  it('rejects invalid email format', () => {
    const errs = validateLogin('notanemail', 'ValidPass@1');
    expect(errs.some(e => e.includes('email'))).toBe(true);
  });

  it('rejects empty password', () => {
    const errs = validateLogin('user@mti.co.ke', '');
    expect(errs.some(e => e.includes('Password'))).toBe(true);
  });
});

// ── TOTP Code Validation ──────────────────────────────────────

describe('TOTP code validation', () => {
  const isValidTotp = (code: string): boolean => /^\d{6}$/.test(code);

  it('accepts 6-digit code', () => {
    expect(isValidTotp('123456')).toBe(true);
    expect(isValidTotp('000000')).toBe(true);
    expect(isValidTotp('999999')).toBe(true);
  });

  it('rejects 5-digit code', () => {
    expect(isValidTotp('12345')).toBe(false);
  });

  it('rejects 7-digit code', () => {
    expect(isValidTotp('1234567')).toBe(false);
  });

  it('rejects letters', () => {
    expect(isValidTotp('ABCDEF')).toBe(false);
    expect(isValidTotp('12345A')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidTotp('')).toBe(false);
  });
});

// ── Registration Password Strength ───────────────────────────

describe('Registration password strength checker', () => {
  const check = (pwd: string) => ({
    hasUpper:   /[A-Z]/.test(pwd),
    hasLower:   /[a-z]/.test(pwd),
    hasNumber:  /[0-9]/.test(pwd),
    hasSpecial: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pwd),
    hasLength:  pwd.length >= 8,
  });

  const isStrong = (pwd: string) => Object.values(check(pwd)).every(Boolean);

  it('accepts a strong password', () => {
    expect(isStrong('SecurePass@123')).toBe(true);
  });

  it('rejects password without uppercase', () => {
    expect(isStrong('securepass@123')).toBe(false);
  });

  it('rejects password without lowercase', () => {
    expect(isStrong('SECUREPASS@123')).toBe(false);
  });

  it('rejects password without number', () => {
    expect(isStrong('SecurePass@abc')).toBe(false);
  });

  it('rejects password without special character', () => {
    expect(isStrong('SecurePass123')).toBe(false);
  });

  it('rejects password shorter than 8 characters', () => {
    expect(isStrong('Sec@1')).toBe(false);
  });
});

// ── Kenya Phone Number Validation ────────────────────────────

describe('Kenya phone number format', () => {
  const isValidKenyaPhone = (phone: string): boolean =>
    /^\+254[17]\d{8}$/.test(phone);

  it('accepts +254712345678 (Safaricom)', () => {
    expect(isValidKenyaPhone('+254712345678')).toBe(true);
  });

  it('accepts +254100000000 (Telkom)', () => {
    expect(isValidKenyaPhone('+254100000000')).toBe(true);
  });

  it('rejects without +254 prefix', () => {
    expect(isValidKenyaPhone('0712345678')).toBe(false);
  });

  it('rejects wrong country code', () => {
    expect(isValidKenyaPhone('+255712345678')).toBe(false);
  });

  it('rejects too-short number', () => {
    expect(isValidKenyaPhone('+25471234567')).toBe(false);
  });

  it('rejects too-long number', () => {
    expect(isValidKenyaPhone('+2547123456789')).toBe(false);
  });
});

// ── Role-Based Redirect Logic ─────────────────────────────────

describe('Role-based dashboard redirect', () => {
  const getRedirectPath = (role: string): string => {
    if (role === 'SUPER_ADMIN') return '/admin';
    if (role === 'WHOLESALER')  return '/dashboard/wholesaler';
    return '/dashboard';
  };

  it('RETAILER → /dashboard', () => {
    expect(getRedirectPath('RETAILER')).toBe('/dashboard');
  });

  it('WHOLESALER → /dashboard/wholesaler', () => {
    expect(getRedirectPath('WHOLESALER')).toBe('/dashboard/wholesaler');
  });

  it('SUPER_ADMIN → /admin', () => {
    expect(getRedirectPath('SUPER_ADMIN')).toBe('/admin');
  });

  it('unknown role → /dashboard (safe default)', () => {
    expect(getRedirectPath('UNKNOWN')).toBe('/dashboard');
  });
});

// ── MTI Score Delta Display ───────────────────────────────────

describe('MTI score delta display', () => {
  const formatDelta = (before: number, after: number): string => {
    const d = after - before;
    return d > 0 ? `+${d}` : String(d);
  };

  const getDeltaColour = (before: number, after: number): string => {
    const d = after - before;
    if (d > 0) return 'text-green-600';
    if (d < 0) return 'text-red-500';
    return 'text-slate-400';
  };

  it('on-time settlement: +5 displayed as "+5"', () => {
    expect(formatDelta(50, 55)).toBe('+5');
  });

  it('late settlement: -10 displayed as "-10"', () => {
    expect(formatDelta(50, 40)).toBe('-10');
  });

  it('positive delta → green text', () => {
    expect(getDeltaColour(50, 55)).toBe('text-green-600');
  });

  it('negative delta → red text', () => {
    expect(getDeltaColour(50, 40)).toBe('text-red-500');
  });

  it('no change → slate text', () => {
    expect(getDeltaColour(50, 50)).toBe('text-slate-400');
  });
});

// ── KES Amount Formatting ─────────────────────────────────────

describe('KES amount formatting', () => {
  const formatKes = (kes: number): string =>
    `KES ${kes.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  it('formats KES 59 correctly', () => {
    expect(formatKes(59)).toContain('59');
    expect(formatKes(59)).toContain('KES');
  });

  it('formats KES 10,000 with comma separator', () => {
    expect(formatKes(10000)).toContain('10,000');
  });

  it('formats KES 0.50 with decimals', () => {
    expect(formatKes(0.5)).toContain('0.50');
  });

  it('always starts with KES', () => {
    [1, 59, 150, 500, 10000, 50000].forEach(v => {
      expect(formatKes(v).startsWith('KES ')).toBe(true);
    });
  });
});

// ── Terminology Compliance (UI strings) ──────────────────────

describe('MTI UI terminology compliance', () => {
  const bannedTerms = ['loan', 'lender', 'borrower', 'repayment', 'lending'];

  const uiStrings = [
    'Request a Stock Advance',
    'Active Stock Advances',
    'Settlement History',
    'Trade Credit Capacity',
    'MTI Score',
    'Find Wholesalers Near Me',
    'M-PESA Settlement',
    'Stock Advance approved',
    'Pay via M-PESA',
    'Facilitation Fee',
  ];

  uiStrings.forEach((str) => {
    it(`"${str}" contains no banned terminology`, () => {
      const lower = str.toLowerCase();
      bannedTerms.forEach((term) => {
        expect(lower).not.toContain(term);
      });
    });
  });
});
