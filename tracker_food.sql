-- Run once in Supabase (SQL Editor → New query → paste → Run). Safe to re-run.
-- Food log: one row per item you add on the Food tab.
CREATE TABLE IF NOT EXISTS tracker_food (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  meal text NOT NULL CHECK (meal IN ('breakfast','lunch','dinner','snacks')),
  name text NOT NULL,
  kcal integer NOT NULL CHECK (kcal >= 0),
  protein numeric,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tracker_food_date_idx ON tracker_food (date);
ALTER TABLE tracker_food ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='tracker_food' AND policyname='allow_all_food') THEN
    CREATE POLICY "allow_all_food" ON tracker_food FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Daily protein total, kept next to calories so Trends and the weekly sheet can use it
ALTER TABLE tracker_entries ADD COLUMN IF NOT EXISTS protein numeric;
