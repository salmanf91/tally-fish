const db = require('./index');

let weightKgPresent = false;

async function tryQuery(sql, label) {
  try {
    await db.query(sql);
    return true;
  } catch (err) {
    console.warn(`[Database] Schema auto-heal notice (${label}):`, err.message);
    return false;
  }
}

/**
 * Ensures backward-compatible columns and constraints exist.
 * Each patch runs in its own try/catch so an earlier constraint failure
 * (e.g., duplicate daily_sl_no in legacy data) never skips newer columns.
 */
async function autoHealSchema() {
  await tryQuery(
    'ALTER TABLE entry_rates DROP CONSTRAINT IF EXISTS uq_entry_rates_entry_fish',
    'drop uq_entry_rates_entry_fish'
  );
  await tryQuery(
    'ALTER TABLE entry_boxes ADD COLUMN IF NOT EXISTS fish_count integer',
    'entry_boxes.fish_count'
  );
  await tryQuery(
    'ALTER TABLE entry_boxes ADD COLUMN IF NOT EXISTS box_group_id integer DEFAULT 1',
    'entry_boxes.box_group_id'
  );
  await tryQuery(
    'ALTER TABLE entry_boxes ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(12, 2)',
    'entry_boxes.weight_kg'
  );
  await tryQuery(
    'ALTER TABLE parties ADD COLUMN IF NOT EXISTS whatsapp_no VARCHAR(25)',
    'parties.whatsapp_no'
  );
  await tryQuery(
    'ALTER TABLE entries DROP CONSTRAINT IF EXISTS uq_entries_branch_date_sl_no',
    'drop uq_entries_branch_date_sl_no'
  );
  await tryQuery(
    'ALTER TABLE entries ALTER COLUMN daily_sl_no DROP NOT NULL',
    'entries.daily_sl_no nullable'
  );
  await tryQuery(
    `
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'uq_entries_branch_sl_no'
        ) THEN
          ALTER TABLE entries ADD CONSTRAINT uq_entries_branch_sl_no UNIQUE (branch_id, daily_sl_no);
        END IF;
      END $$;
    `,
    'add uq_entries_branch_sl_no'
  );

  weightKgPresent = false;
  await hasEntryBoxWeightColumn();
}

/**
 * Checks if entry_boxes.weight_kg exists (attempting lazy auto-heal if missing).
 * Caches true once verified so steady-state overhead is zero.
 */
async function hasEntryBoxWeightColumn() {
  if (weightKgPresent) return true;

  try {
    const colRes = await db.query(
      `
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'entry_boxes'
        AND column_name = 'weight_kg'
      LIMIT 1
      `
    );
    if (colRes.rows.length > 0) {
      weightKgPresent = true;
      return true;
    }

    const patched = await tryQuery(
      'ALTER TABLE entry_boxes ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(12, 2)',
      'lazy entry_boxes.weight_kg'
    );
    if (patched) {
      weightKgPresent = true;
      return true;
    }
  } catch (err) {
    console.warn('[Database] Column check notice (entry_boxes.weight_kg):', err.message);
  }

  return false;
}

module.exports = {
  autoHealSchema,
  hasEntryBoxWeightColumn,
};
