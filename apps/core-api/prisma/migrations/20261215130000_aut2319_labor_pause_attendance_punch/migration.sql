-- AUT-2319: labor entries closed by a Gehen/Pause/Arzt punch get their own pause
-- reason, distinct from a manual "OTHER" pause and the nightly AUTO_SHIFT_CLOSE.
ALTER TYPE "LaborPauseReason" ADD VALUE 'ATTENDANCE_PUNCH';
