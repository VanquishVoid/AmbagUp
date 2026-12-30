-- High-demand features migration:
-- 1. Expense categories, due dates, and original foreign currency metadata
-- 2. Ghost / unregistered guest members per room
-- 3. Chronological room activity audit log

ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS due_date DATE,
  ADD COLUMN IF NOT EXISTS original_currency TEXT DEFAULT 'PHP',
  ADD COLUMN IF NOT EXISTS original_amount NUMERIC(12, 2);

CREATE TABLE IF NOT EXISTS public.room_guests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  share_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  paid BOOLEAN NOT NULL DEFAULT FALSE,
  paid_at TIMESTAMPTZ,
  claimed_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_guests_room_id ON public.room_guests(room_id);

CREATE TABLE IF NOT EXISTS public.room_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_room_audit_logs_room_id_created ON public.room_audit_logs(room_id, created_at DESC);

ALTER TABLE public.room_guests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_audit_logs ENABLE ROW LEVEL SECURITY;
