export type IssuedPass = {
  bookingId?: string;
  gatePassId: string;
  /** Raw gate-pass token. Shown once and never stored. */
  token: string;
  expiresAt: string;
};

export type BookingActionState = {
  error?: string;
  success?: IssuedPass & { bookingId: string };
};

export type SimpleActionResult = { error?: string; success?: string };

export type ReissueActionResult = { error?: string; success?: IssuedPass };
